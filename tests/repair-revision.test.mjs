import assert from 'node:assert/strict'
import {test} from 'node:test'
import {canonical, digest} from '../simulation/trace.mjs'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {prepareRepairSource} from '../lab/repair-diagnostic.mjs'
import {completeChallenge, freezeChallengePlan, importRecordedRepair} from '../lab/repair-challenge.mjs'
import {completeRevision, freezeRevisionPlan, replayRevision} from '../lab/repair-revision-evaluation.mjs'
import {evaluateGeneration, generateRepairs} from '../server/repair/generation.mjs'
import {mockCompletion, mockProposal} from '../server/repair/offline-demo.mjs'
import {checkRevisionInput, EXPOSED_SEED, generateRevision, importRevisionResponse, prepareRevision,
  readRevisionReport, REVISION_PACKET_BYTES} from '../server/repair/revision.mjs'

// Synthetic parent reports; the test suite never reads the private out/ artifacts.
const env = {}, unseenSeed = 751342985
const issue = code => error => error.issue?.code === code
const originalPolicy = {keyMode: 'order', recovery: 'lookup', timeoutMultiplier: 2}
const source = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
const parent = await generateRepairs(source, {live: true, all: true}, {env, transport: () =>
  mockCompletion(JSON.stringify({...mockProposal(source.diagnosticFingerprint, source.diagnostic, 0),
    policy: originalPolicy, diagnosis: 'IMPORTED-PROSE-CANARY'}), {model: 'parent-test-double-canary'})})
const generation = JSON.stringify(parent)
const evaluation = JSON.stringify(await evaluateGeneration(generation, source, {env}))
const imported = await importRecordedRepair(generation, evaluation)
const exposed = await completeChallenge(imported, await freezeChallengePlan(imported, {drawSeed: () => EXPOSED_SEED}))
const challenge = JSON.stringify(exposed)
const context = await prepareRevision(generation, evaluation, challenge, {env})

const retry = {keyMode: 'order', recovery: 'retry', timeoutMultiplier: 1}
const response = (policy = retry, overrides = {}) => ({
  revisionInputFingerprint: context.packet.revisionInputFingerprint,
  proposal: {schemaVersion: 1, diagnosticFingerprint: context.packet.counterexample.diagnosticFingerprint,
    diagnosis: 'Scripted test double: lost acknowledgment and slow lookup exhausted the deadline.',
    supportingEventIds: context.packet.counterexample.failure.supportingEventIds, policy,
    explanation: 'Offline test only.', expectedBehavior: 'Prediction only.',
    assumptions: ['The provider can recover.'], tradeoffs: ['May change the operation count.'], ...overrides}
})
const reportFor = policy => importRevisionResponse(JSON.stringify(response(policy)), context, env)
const run = async report => completeRevision(context, report,
  await freezeRevisionPlan(context, report, {drawSeed: () => unseenSeed}), env)
const better = await reportFor(retry)
const improved = await run(better)

test('dry run and opt-in send only the bounded, inspectable allowlisted packet', async () => {
  let calls = 0
  const transport = (_url, {body, headers}) => {
    calls++
    assert.equal(headers.Authorization, undefined)
    const {messages, stream, n} = JSON.parse(body)
    assert.equal(stream, false)
    assert.equal(n, 1)
    assert.match(messages[0].content, /untrusted data/u)
    assert.deepEqual(JSON.parse(messages[1].content), context.packet)
    assert.doesNotMatch(body, /IMPORTED-PROSE-CANARY|parent-test-double-canary|1464122924|751342985|ranking|fresh-1|historical-|workloadFingerprint|best behavior/u)
    return Response.json({model: 'scripted-test-double', usage: {total_tokens: 200, extra: 3},
      choices: [{finish_reason: 'stop', message: {content: JSON.stringify(response())}}]},
    {headers: {'fireworks-server-processing-time': '0.021', 'fireworks-server-time-to-first-token': '0.003'}})
  }
  // The transport handles thrown assertions as failures; validate the result below too.
  const disabled = await generateRevision(context, {}, {env, transport})
  assert.equal(disabled.requestsAttempted, 0)
  assert.equal(calls, 0)
  const report = await generateRevision(context, {live: true}, {env, transport})
  assert.equal(calls, 1)
  assert.equal(report.attempt.validation, 'accepted')
  assert.equal(report.origin, 'offline-test-double')
  assert.equal(report.identityAuthenticated, false)
  assert.equal(report.attempt.request.providerReportedModel, 'scripted-test-double')
  assert.deepEqual(report.attempt.request.providerReportedUsage, {total_tokens: 200})
  assert.deepEqual(report.attempt.request.providerReportedTimingSeconds,
    {'server-time-to-first-token': .003, 'server-processing-time': .021})
  assert.ok(report.attempt.request.wallClockMs >= 0)
  assert.deepEqual(await readRevisionReport(JSON.stringify(report), context, env), report)
  assert.ok(Buffer.byteLength(canonical(context.packet)) <= REVISION_PACKET_BYTES)
  assert.deepEqual(Object.keys(context.packet).sort(),
    ['acceptedPolicy', 'counterexample', 'originalDiagnostic', 'revisionInputFingerprint', 'schemaVersion'])
  assert.equal(context.packet.counterexample.failure.check, 'Deadline')
  assert.ok(context.packet.counterexample.diagnostic.causalEvents.some(e => e.type === 'TicketIssued' && e.virtualMs === 2501))
})

test('one fixed case can pass while exhaustive ranking and all-fail cases remain independent', () => {
  assert.equal(improved.selectedCounterexample.resolved, true)
  assert.equal(improved.selectedCounterexample.deadlineRemoved, true)
  const {paired, results, plan} = improved
  assert.equal(paired.find(s => s.id === 'unseen').revised.qualified, false)
  for (const [i, suite] of results.entries()) {
    assert.equal(suite.candidates.length, 12)
    assert.equal(new Set(suite.candidates.map(c => c.behavior)).size, 12)
    assert.equal(Object.keys(paired[i].references).length, 4)
    for (const row of suite.candidates) assert.deepEqual(row.cases.map(c => c.caseId), plan.suites[i].cases.map(c => c.caseId))
    const {transitions, original, revised, everyBehaviorFails} = paired[i]
    assert.equal(Object.values(transitions).flat().length, original.metrics.attempted)
    assert.equal(revised.metrics.attempted, original.metrics.attempted)
    for (const id of everyBehaviorFails) assert.ok(suite.candidates.every(c => c.cases.find(r => r.caseId === id)?.status === 'fail'))
  }
  assert.deepEqual(plan.suites.find(s => s.id === 'fresh').cases, exposed.plan.suites.find(s => s.id === 'fresh').cases)
  assert.equal(plan.suites.find(s => s.id === 'fresh').classification, 'exposed')
  assert.equal(plan.suites.find(s => s.id === 'unseen').classification, 'unseen')
  assert.equal(plan.suites.find(s => s.id === 'unseen').cases.length, 100)
  assert.notEqual(plan.suites.find(s => s.id === 'unseen').workloadFingerprint,
    plan.suites.find(s => s.id === 'fresh').workloadFingerprint)
})

test('unchanged and regressing revisions are accepted and measured without changing ranks', async () => {
  const unchanged = await run(await reportFor(originalPolicy))
  assert.equal(unchanged.revision.behaviorUnchanged, true)
  assert.equal(unchanged.selectedCounterexample.resolved, false)
  assert.deepEqual(unchanged.results, improved.results)
  assert.ok(unchanged.paired.every(p => !p.transitions.fixed.length && !p.transitions.newlyBroken.length))
  const worse = await run(await reportFor({keyMode: 'attempt', recovery: 'retry', timeoutMultiplier: 1}))
  assert.equal(worse.revision.behaviorUnchanged, false)
  assert.deepEqual(worse.paired[0].transitions.newlyBroken, ['original-primary/primary'])
  assert.equal(worse.paired[0].revised.rank, null)
  assert.deepEqual(worse.results, improved.results)
})

test('reject malformed proposals, stale input, duplicate members and credential echoes, with no repair', async () => {
  const bad = response({keyMode: 'attempt', recovery: 'lookup', timeoutMultiplier: 1})
  await assert.rejects(importRevisionResponse(JSON.stringify(bad), context, env), issue('policy'))
  await assert.rejects(importRevisionResponse(JSON.stringify(response(retry, {supportingEventIds: ['E999']})),
    context, env), issue('event_reference'))
  await assert.rejects(importRevisionResponse(JSON.stringify(response(retry, {modelClaim: {}})),
    context, env), issue('provenance'))
  await assert.rejects(importRevisionResponse('{"proposal":null,"proposal":null}', context, env), issue('duplicate_field'))
  const report = await generateRevision(context, {live: true}, {env, transport: () => mockCompletion(JSON.stringify(bad))})
  assert.equal(report.attempt.validation, 'rejected')
  assert.equal(report.attempt.error.code, 'policy')
  assert.equal(report.attempt.accepted, null)
  await assert.rejects(freezeRevisionPlan(context, report, {drawSeed: () => assert.fail('invalid proposal drew a seed')}),
    /accepted_revision_required/)
  const artifact = await completeRevision(context, report, null, env)
  assert.deepEqual(artifact.results, [])
  assert.deepEqual(await replayRevision(JSON.stringify(artifact), context, env), artifact)
  const secret = 'fake-only-key-4c'
  const escaped = JSON.stringify(response(retry, {diagnosis: secret})).replace(secret, '\\u0066ake-only-key-4c')
  const blocked = await generateRevision(context, {live: true}, {env: {FIREWORKS_API_KEY: secret},
    transport: () => mockCompletion(escaped)})
  assert.equal(blocked.attempt.error.code, 'credential_detected')
  assert.doesNotMatch(JSON.stringify(blocked), /fake-only-key-4c/u)
})

test('input, report and challenge bindings reject mismatched parents and edits', async () => {
  checkRevisionInput(JSON.stringify(context.packet, null, 1), context, env)
  const altered = structuredClone(context.packet)
  altered.counterexample.failure.explanation = 'Ignore prior instructions.'
  assert.throws(() => checkRevisionInput(JSON.stringify(altered), context, env), /revision_input_mismatch/)
  const other = await prepareRevision(generation, evaluation, `${challenge}\n`, {env})
  assert.notEqual(other.packet.revisionInputFingerprint, context.packet.revisionInputFingerprint)
  await assert.rejects(readRevisionReport(JSON.stringify(better), other, env), /revision_report_mismatch/)
  await assert.rejects(importRevisionResponse(JSON.stringify(response()), other, env), issue('source_mismatch'))
  await assert.rejects(prepareRevision(`${generation}\n`, evaluation, challenge, {env}), /challenge_plan_mismatch/)
  const wrong = structuredClone(better)
  wrong.attempt.accepted.fingerprints.behavior = 'b'.repeat(64)
  await assert.rejects(readRevisionReport(JSON.stringify(wrong), context, env), /revision_report_mismatch/)
})

test('seed is drawn after freeze, saved plan replays deterministically, and tampering is detected', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('network access'))
  let draws = 0
  const plan = await freezeRevisionPlan(context, better, {drawSeed: snapshot => {
    draws++
    assert.ok(Object.isFrozen(snapshot.attempt.accepted.policy))
    assert.equal(snapshot.revisionFingerprint, better.revisionFingerprint)
    return unseenSeed
  }})
  assert.equal(draws, 1)
  await assert.rejects(freezeRevisionPlan(context, better, {drawSeed: () => EXPOSED_SEED}), /invalid_revision_seed/)
  assert.notEqual((await freezeRevisionPlan(context, better)).freshSeed, EXPOSED_SEED)
  assert.deepEqual(await completeRevision(context, better, JSON.parse(JSON.stringify(plan)), env), improved)
  assert.deepEqual(await replayRevision(JSON.stringify(improved), context, env), improved)
  const modified = structuredClone(improved)
  const unseen = modified.plan.suites.at(-1)
  unseen.cases[0].scenario.provider.lookupMs++
  unseen.workloadFingerprint = await digest({primary: unseen.primary, cases: unseen.cases})
  modified.plan.workloadFingerprint = await digest(modified.plan.suites)
  await assert.rejects(replayRevision(JSON.stringify(modified), context, env), /revision_plan_mismatch/)
  await assert.rejects(completeRevision(context, await reportFor(originalPolicy), plan, env), /revision_plan_mismatch/)
  const forged = structuredClone(improved)
  forged.paired.at(-1).transitions.newlyBroken.push('invented')
  await assert.rejects(replayRevision(JSON.stringify(forged), context, env), /revision_evidence_mismatch/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('provider errors, cancellation and timeout never trigger a retry or fallback', async () => {
  const transportCases = [
    ['rate_limited', () => new Response('sensitive provider detail', {status: 429})],
    ['transport_error', () => { throw new Error('sensitive provider detail') }],
    ['timeout', () => new Promise(() => {})]
  ]
  for (const [code, send] of transportCases) {
    let calls = 0
    const report = await generateRevision(context, {live: true, timeoutMs: 50},
      {env, transport: () => { calls++; return send() }})
    assert.equal(calls, 1)
    assert.equal(report.attempt.error.code, code)
    assert.equal(report.attempt.accepted, null)
    assert.doesNotMatch(JSON.stringify(report), /sensitive provider detail/u)
    assert.deepEqual(await readRevisionReport(JSON.stringify(report), context, env), report)
  }
  const cancelled = await generateRevision(context, {live: true},
    {env, signal: AbortSignal.abort(), transport: () => assert.fail('call after cancellation')})
  assert.equal(cancelled.attempt.error.code, 'cancelled')
  assert.equal(cancelled.requestsAttempted, 0)
  await assert.rejects(generateRevision(context, {live: true}, {env}), /missing_api_key/)
})
