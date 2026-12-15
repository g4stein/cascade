import assert from 'node:assert/strict'
import {test} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {prepareRepairSource} from '../lab/repair-diagnostic.mjs'
import {evaluateRepairs, replayRepair} from '../lab/repair-evaluation.mjs'
import {validateRepairProposal} from '../lab/repair-proposal.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {fixture} from '../scenarios/fixtures.mjs'
import {configuration, RESPONSE_BYTES} from '../server/repair/fireworks.mjs'
import {dryRun, evaluateGeneration, generateRepairs, generationOutcome, replayGeneration} from '../server/repair/generation.mjs'
import {mockCompletion, mockProposal, offlineDemoTransport} from '../server/repair/offline-demo.mjs'
import {browserBoundary} from '../vite.config.mjs'

const source = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
const proposal = () => mockProposal(source.diagnosticFingerprint, source.diagnostic, 0)
const response = (p = proposal(), metadata) => mockCompletion(JSON.stringify(p), metadata)
const run = (transport, options, deps) => generateRepairs(source, {live: true, ...options}, {env: {}, transport, ...deps})
const stringify = JSON.stringify
const first = report => report.attempts[0]

test('default execution and planning never reach the network, even with a key configured', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch') })
  const env = {FIREWORKS_API_KEY: 'fake-test-key-only'}
  assert.equal(configuration({}, env).apiKeyConfigured, true)
  assert.deepEqual(dryRun(source, {}, env), {requestCount: 1, perspectives: ['reliability'], model: 'auto',
    diagnosticBytes: 3084, maxOutputTokens: 1024})
  assert.equal((await generateRepairs(source, {}, {env})).requestsAttempted, 0)
  assert.equal(fetch.mock.callCount(), 0)
})

test('compatible response is frozen; fixed URL, JSON protocol and configured output budget', async () => {
  const usage = {prompt_tokens: 1490, completion_tokens: 280, total_tokens: 1770}
  const report = await run((url, init) => {
    assert.equal(url, 'https://api.fireworks.ai/inference/v1/chat/completions')
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    const request = JSON.parse(init.body)
    assert.deepEqual(request.response_format, {type: 'json_object'})
    assert.equal(request.model, 'auto')
    assert.equal(request.max_tokens, 800)
    assert.deepEqual(JSON.parse(request.messages[1].content), {diagnostic: source.diagnostic, diagnosticFingerprint: source.diagnosticFingerprint})
    return response(proposal(), {model: 'accounts/example/models/mock', usage})
  }, {maxOutputTokens: 800})
  const attempt = first(report)
  assert.equal(report.origin, 'offline-test-double')
  assert.equal(report.requestsAttempted, 1)
  assert.equal(attempt.validation, 'accepted')
  assert.equal(attempt.request.providerReportedModel, 'accounts/example/models/mock')
  assert.deepEqual(attempt.request.providerReportedUsage, usage)
  assert.match(attempt.request.timestamp, /Z$/u)
  assert.ok(attempt.request.wallClockMs >= 0)
  assert.ok(Object.isFrozen(attempt.accepted.proposal.policy))
})

test('all three receive identical evidence and distinct instructions with at most two in flight', async () => {
  const requests = []
  let active = 0, peak = 0
  const report = await run(async (url, init) => {
    requests.push(JSON.parse(init.body).messages)
    peak = Math.max(peak, ++active)
    await delay(5)
    --active
    return offlineDemoTransport(url, init)
  }, {all: true})
  assert.equal(peak, 2)
  assert.equal(requests.length, 3)
  assert.equal(new Set(requests.map(messages => messages[1].content)).size, 1)
  assert.equal(new Set(requests.map(messages => messages[0].content)).size, 3)
  assert.deepEqual(report.attempts.map(a => a.validation), ['accepted', 'accepted', 'accepted'])
  assert.equal(new Set(report.attempts.map(a => a.accepted.fingerprints.proposal)).size, 3)
  assert.deepEqual(report.behaviors[0].perspectives, ['reliability', 'performance'])
  assert.equal(report.behaviors[1].referenceEquivalent, 'reconcile')
})

test('three identical proposals share one behavior and one ranking slot', async () => {
  const generated = await run(() => response(), {all: true})
  assert.equal(generated.behaviors.length, 1)
  assert.equal(generated.behaviors[0].perspectives.length, 3)
  const {evaluation} = await evaluateGeneration(stringify(generated), source, {env: {}})
  assert.equal(evaluation.comparison.candidates.length, 5)
  assert.equal(new Set(evaluation.results.map(r => r.comparisonPolicyId)).size, 1)
  assert.equal(evaluation.comparison.ranking.filter(r => r.policyId === 'repair-order-retry-2').length, 1)
})

for (const [label, content, expected] of [
  ['malformed JSON', () => '{invalid', 'json'],
  ['invalid policy', () => stringify({...proposal(), policy: {keyMode: 'attempt', recovery: 'lookup', timeoutMultiplier: 2}}), 'policy'],
  ['unsupported field', () => stringify({...proposal(), score: 20}), 'unknown_field'],
  ['nonexistent citation', () => stringify({...proposal(), supportingEventIds: ['e999999']}), 'event_reference'],
  ['model claims', () => stringify({...proposal(), modelClaim: {provider: 'mock', model: 'claimed'}}), 'provenance'],
  ['oversized proposal', () => ' '.repeat(8193), 'size']
]) test(`${label} is rejected without substituting a fixture`, async () => {
  const a = first(await run(() => mockCompletion(content())))
  assert.equal(a.validation, 'rejected')
  assert.equal(a.error.code, expected)
  assert.equal(a.accepted, null)
})

for (const [status, code] of [[400, 'bad_request'], [401, 'unauthorized'], [403, 'forbidden'],
  [413, 'payload_too_large'], [429, 'rate_limited'], [500, 'provider_unavailable']]) {
  test(`HTTP ${status} is classified without exposing bodies or retrying`, async () => {
    let calls = 0
    const report = await run(() => { calls++; return new Response('internal details', {status}) })
    assert.deepEqual(first(report).error, {code, status})
    assert.equal(first(report).validation, 'not_run')
    assert.equal(calls, 1)
    assert.ok(!stringify(report).includes('internal details'))
  })
}

test('timeout aborts transport and stalled body reads', async () => {
  let signal
  let report = await run((_url, init) => { signal = init.signal; return new Promise(() => {}) }, {timeoutMs: 15})
  assert.equal(first(report).error.code, 'timeout')
  assert.equal(signal.aborted, true)
  let cancelled = false
  report = await run(() => new Response(new ReadableStream({cancel() { cancelled = true }})), {timeoutMs: 15})
  assert.equal(first(report).error.code, 'timeout')
  assert.equal(cancelled, true)
})

test('external cancellation prevents queued requests and aborts in-flight work', async () => {
  const controller = new AbortController()
  let calls = 0
  const report = await run((_url, init) => {
    calls++
    queueMicrotask(() => controller.abort('private reason'))
    return new Promise(resolve => init.signal.addEventListener('abort', () => resolve(response()), {once: true}))
  }, {all: true, concurrency: 1}, {signal: controller.signal})
  assert.equal(calls, 1)
  assert.equal(report.requestsAttempted, 1)
  assert.ok(report.attempts.every(a => a.error.code === 'cancelled'))
  assert.ok(!stringify(report).includes('private reason'))
})

test('missing live key fails before a transport invocation', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch') })
  await assert.rejects(generateRepairs(source, {live: true}, {env: {}}), /missing_api_key/u)
  assert.equal(fetch.mock.callCount(), 0)
})

test('omitted model and usage stay unknown, including for auto', async () => {
  const report = await run(() => response())
  assert.equal(report.plan.model, 'auto')
  assert.equal(first(report).request.providerReportedModel, null)
  assert.equal(first(report).request.providerReportedUsage, null)
})

test('oversized provider bodies are rejected with and without Content-Length', async () => {
  for (const headers of [{}, {'Content-Length': String(RESPONSE_BYTES + 1)}]) {
    const a = first(await run(() => new Response('x'.repeat(RESPONSE_BYTES + 1), {headers})))
    assert.equal(a.error.code, 'response_too_large')
  }
})

test('malformed provider envelope and truncated completion fail closed', async () => {
  assert.equal(first(await run(() => new Response('{invalid'))).error.code, 'invalid_response')
  const truncated = {choices: [{finish_reason: 'length', message: {content: stringify(proposal())}}]}
  assert.equal(first(await run(() => Response.json(truncated))).error.code, 'invalid_completion')
})

test('partial failures retain successes and deterministic evaluation replays with no further inference', async () => {
  let calls = 0
  const generated = await run((url, init) => ++calls === 2 ? new Response(null, {status: 429}) : offlineDemoTransport(url, init), {all: true})
  assert.deepEqual(generated.attempts.map(a => a.validation), ['accepted', 'not_run', 'accepted'])
  const a = await evaluateGeneration(stringify(generated), source, {env: {}})
  const b = await evaluateGeneration(stringify(generated), source, {env: {}})
  assert.deepEqual(a, b)
  assert.deepEqual(await replayGeneration(stringify(a), source, {env: {}}), a)
  assert.equal(calls, 3)
  assert.deepEqual(generationOutcome(a).perspectives.map(p => p.execution?.status ?? null), ['pass', null, 'pass'])
  const modified = structuredClone(a)
  modified.evaluation.results[0].primary.status = 'fail'
  await assert.rejects(replayGeneration(stringify(modified), source, {env: {}}), /generation_evidence_mismatch/u)
})

test('budget and concurrency violations fail before any requests', async () => {
  let calls = 0
  const send = () => { calls++; return response() }
  await assert.rejects(run(send, {all: true, requestBudget: 2}), /request_budget/u)
  await assert.rejects(run(send, {requestBudget: 4}), /request_budget/u)
  await assert.rejects(run(send, {all: true, concurrency: 3}), /invalid_concurrency/u)
  assert.equal(calls, 0)
})

test('credentials cannot slip into requests, errors, response metadata or decoded proposals', async () => {
  const key = 'fake-private-canary', env = {FIREWORKS_API_KEY: key}
  assert.ok(!stringify(configuration({}, env)).includes(key))
  await assert.rejects(run(() => response(), {model: key}, {env}), /credential_detected/u)
  const transports = [
    (_url, init) => { assert.equal(init.headers.Authorization, undefined); throw new Error(key) },
    () => response(proposal(), {model: key}),
    () => mockCompletion(stringify({...proposal(), explanation: key}).replace(key, '\\u0066ake-private-canary')),
    () => new Response(key, {status: 401})
  ]
  for (const [i, transport] of transports.entries()) {
    const report = await run(transport, {}, {env})
    assert.equal(first(report).error.code, ['transport_error', 'credential_detected', 'credential_detected', 'unauthorized'][i])
    assert.ok(!stringify(await evaluateGeneration(stringify(report), source, {env})).includes(key))
  }
})

test('Phase 4A does not promote imported claims and replayed live labels are unauthenticated', async () => {
  const json = stringify({...proposal(), modelClaim: {provider: 'Fireworks', model: 'claimed'}})
  const manual = await evaluateRepairs(source, [{json: stringify(proposal()), origin: 'manual-fixture'}])
  assert.equal((await replayRepair(stringify(manual))).accepted[0].provenance.origin, 'manual-fixture')
  await assert.rejects(validateRepairProposal(json, source, {origin: 'manual-fixture'}), {issue: {code: 'provenance', path: '$.modelClaim', message: 'Manual fixtures cannot claim a model identity'}})
  const imported = await validateRepairProposal(json, source)
  assert.deepEqual(imported.provenance, {origin: 'imported', modelIdentityVerified: false})
  const testReport = await run(() => response())
  const relabeled = await evaluateGeneration(stringify({...testReport, origin: 'live-provider'}), source, {env: {}})
  assert.equal(generationOutcome(relabeled).origin, 'previously-recorded-response')
  assert.equal(generationOutcome(relabeled).recordedOriginAuthenticated, false)
  assert.equal(relabeled.evaluation.accepted[0].provenance.modelIdentityVerified, false)
})

test('production bundle guard rejects server imports, SDKs and credential text', () => {
  const {moduleParsed, generateBundle} = browserBoundary()
  const ctx = {error: message => { throw new Error(message) }}
  for (const id of ['/repo/server/repair/fireworks.mjs', '/repo/node_modules/openai/index.mjs', '__vite-browser-external:node:fs/promises']) {
    assert.throws(() => moduleParsed.call(ctx, {id: '/repo/src/main.mjs', importedIds: [id], dynamicallyImportedIds: []}), /Server-only/u)
  }
  for (const code of ['FIREWORKS_API_KEY', 'https://api.fireworks.ai/inference/v1/chat/completions']) {
    assert.throws(() => generateBundle.call(ctx, {}, {main: {type: 'chunk', code}}), /credential/u)
  }
})
