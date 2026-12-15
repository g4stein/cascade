import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFile} from 'node:child_process'
import {mkdtemp, readFile, unlink, rmdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {promisify} from 'node:util'
import {canonical, digest} from '../simulation/trace.mjs'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {benchmarkWorkloads, BENCHMARK_SETTINGS} from '../lab/benchmark-core.mjs'
import {prepareRepairSource} from '../lab/repair-diagnostic.mjs'
import {runCandidate} from '../lab/runner.mjs'
import {evaluateGeneration, generateRepairs} from '../server/repair/generation.mjs'
import {mockCompletion, mockProposal} from '../server/repair/offline-demo.mjs'
import {challengeFeedback, challengeRegression, completeChallenge, freezeChallengePlan, importRecordedRepair,
  inspectChallengeCase, replayChallenge, summarizeChallengeRun} from '../lab/repair-challenge.mjs'

const source = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
const behavior = 'order/lookup/2'
const fixtureReport = await generateRepairs(source, {live: true, all: true}, {env: {}, transport: () =>
  mockCompletion(JSON.stringify({...mockProposal(source.diagnosticFingerprint, source.diagnostic, 0),
    policy: {keyMode: 'order', recovery: 'lookup', timeoutMultiplier: 2}}), {model: 'synthetic-fixture'})})
const generation = JSON.stringify(fixtureReport)
const original = JSON.stringify(await evaluateGeneration(generation, source, {env: {}}))
const imported = await importRecordedRepair(generation, original)
const plan = await freezeChallengePlan(imported, {drawSeed: () => 8675309})
const evidence = await completeChallenge(imported, plan)
const summary = id => evidence.results.find(s => s.id === id).candidates.find(c => c.behavior === behavior)

test('recorded proposal and its fingerprint are frozen before entropy; invalid evidence never reaches planning', async () => {
  let draws = 0
  const again = await freezeChallengePlan(imported, {drawSeed: snapshot => {
    draws++
    assert.ok(Object.isFrozen(snapshot.proposals[0].policy))
    assert.ok(Object.isFrozen(snapshot.proposals[0].fingerprints))
    assert.equal(snapshot.fingerprint, plan.proposalFreezeFingerprint)
    return plan.freshSeed
  }})
  assert.equal(draws, 1)
  assert.deepEqual(again, plan)
  await assert.rejects(freezeChallengePlan(structuredClone(imported), {drawSeed: () => assert.fail()}), /validated/)
  assert.equal(plan.sourceEvidence.identityAuthenticated, false)
  assert.equal(plan.proposals[0].providerReportedModel, 'synthetic-fixture')
})

test('the historical benchmark environments and fresh/targeted classifications are explicit', () => {
  assert.deepEqual(plan.suites.map(s => [s.classification, s.cases.length]),
    [['historical', 8], ['historical', 40], ['historical', 40], ['fresh-sampled', 100], ['targeted', 15]])
  for (const lookupMs of [0, 700]) {
    const suite = plan.suites.find(s => s.id === `historical-benchmark-${lookupMs}`)
    const {primary, challengeSets} = benchmarkWorkloads(BENCHMARK_SETTINGS, lookupMs)
    assert.deepEqual(suite.primary, primary)
    assert.deepEqual(suite.cases.map(c => c.scenario), [...challengeSets.values()].flat())
  }
  const fresh = plan.suites.find(s => s.id === 'fresh').cases.map(c => c.scenario)
  assert.ok(fresh.every(s => s.id.startsWith('fresh-')))
  assert.ok(fresh.some(s => ['drop', 'restart'].every(type => s.faults.some(f => f.type === type))))
  assert.ok(fresh.some(s => ['duplicate', 'restart'].every(type => s.faults.some(f => f.type === type))))
})

test('every candidate runs the same case identities; references and agreeing proposals share execution slots', () => {
  assert.equal(plan.proposals.length, 3)
  for (const suite of evidence.results) {
    const workload = plan.suites.find(s => s.id === suite.id)
    assert.equal(suite.candidates.length, 12)
    assert.equal(new Set(suite.candidates.map(c => c.behavior)).size, 12)
    for (const candidate of suite.candidates) {
      assert.deepEqual(candidate.cases.map(c => c.caseId), workload.cases.map(c => c.caseId))
      assert.equal(candidate.metrics.attempted, workload.cases.length)
      assert.equal(candidate.metrics.passed + candidate.metrics.failed + candidate.metrics.skipped, workload.cases.length)
    }
    assert.ok(Object.values(evidence.references).every(ref => suite.candidates.some(c => c.behavior === ref)))
  }
  assert.equal(evidence.failures.length, 1)
})

test('incomplete budget-stopped runs are skipped, not measured as successes', async () => {
  const s = fixture('lost')
  const run = await runCandidate({...s, limits: {...s.limits, maxVirtualMs: 10}}, referencePolicies[2])
  const row = summarizeChallengeRun(run)
  assert.equal(row.status, 'skipped')
  assert.equal(row.reason, 'duration-limit')
  assert.equal(Object.hasOwn(row, 'completed'), false)

  // Same valid source failure, but the primary run for slower configurations
  // hits its scheduler horizon. They cannot rank even if other cases pass.
  const primary = fixture('last-ticket', {confirmationMs: 1001})
  const limited = await prepareRepairSource({...primary, limits: {...primary.limits, maxVirtualMs: 2001}}, referencePolicies[0])
  const report = JSON.stringify(await generateRepairs(limited, {live: true}, {env: {}, transport: () =>
    mockCompletion(JSON.stringify(mockProposal(limited.diagnosticFingerprint, limited.diagnostic, 0)))}))
  const input = await importRecordedRepair(report, JSON.stringify(await evaluateGeneration(report, limited, {env: {}})), {source: limited})
  const result = await completeChallenge(input, await freezeChallengePlan(input, {drawSeed: () => 1}))
  for (const suite of result.results.filter(s => ['fresh', 'targeted', 'historical-73'].includes(s.id))) {
    const row = suite.candidates.find(c => c.behavior === 'order/retry/3')
    assert.equal(row.primary.status, 'skipped')
    assert.equal(row.rank, null)
    assert.equal(row.qualified, false)
  }
})

test('lost acknowledgment lookup deadline is inclusive; same-time reply precedes timeout and lookup', async () => {
  const s = summary('targeted')
  assert.deepEqual(s.cases.slice(0, 6).map(c => [c.status, c.latencies[0], c.deadlineFailures]), [
    ['pass', 2000, 0], ['pass', 2100, 0], ['pass', 2499, 0], ['pass', 2500, 0],
    ['fail', 2501, 1], ['fail', 2700, 1]
  ])
  const at = await inspectChallengeCase(evidence, 'targeted/8', behavior)
  assert.equal(at.execution.events.some(e => e.type === 'Timeout'), false)
  const tie = await inspectChallengeCase(evidence, 'targeted/10', behavior)
  const time = tie.execution.events.filter(e => e.virtualMs === 2500)
  assert.deepEqual(time.filter(e => e.orderId).map(e => e.type), ['ResponseReceived', 'TicketIssued', 'LookupLost'])
})

test('a passing primary is not challenge qualification, even with completed late cases', () => {
  assert.equal(plan.proposals[0].primary.status, 'pass')
  const candidate = summary('targeted')
  assert.equal(candidate.qualified, false)
  assert.equal(candidate.rank, null)
  assert.ok(candidate.metrics.failed > 0)
  assert.ok(candidate.metrics.deadlineFailures > 0)
  assert.deepEqual(evidence.results.find(s => s.id === 'targeted').leaders, [])
  assert.deepEqual(candidate.differenceFromBest, [])
})

test('reduced causal trace, event citations, exact invariant and runnable regression reproduce the failure', async () => {
  const {caseId, counterexample: c} = evidence.failures[0]
  assert.equal(caseId, 'targeted/5')
  const run = await runCandidate(c.replay.scenario, c.replay.policy)
  assert.equal(run.digest, c.replay.digest)
  assert.ok(run.verdict.violations.some(v => canonical(v) === canonical(c.finding)))
  assert.ok(c.supportingEventIds.every(id => c.causalTrace.some(event => event.eventId === id)))
  assert.ok(c.causalTrace.every(event => !event.parentEventId || c.causalTrace.some(e => e.eventId === event.parentEventId)))
  assert.ok(c.causalTrace.some(e => e.type === 'ResponseLost'))
  const folder = await mkdtemp(join(tmpdir(), 'cascade-regression-'))
  const path = join(folder, 'regression.test.mjs')
  // Resolve the same checked-in modules without writing into private out/.
  const regression = challengeRegression(evidence, behavior).replace(/'\.\.\/(simulation|verifier)\/(\w+\.mjs)'/gu,
    (_match, dir, file) => JSON.stringify(new URL(`../${dir}/${file}`, import.meta.url).href))
  try {
    await writeFile(path, regression)
    await promisify(execFile)(process.execPath, ['--test', path])
  } finally { await unlink(path); await rmdir(folder) }
})

test('full offline replay is deterministic and calls no network transport', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'))
  const input = await importRecordedRepair(generation, original)
  const replayed = await replayChallenge(JSON.stringify(evidence), input)
  assert.deepEqual(replayed, evidence)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(replayed.newInferenceRequests, 0)
})

test('tampered original reports and evaluations fail closed', async () => {
  const badGeneration = JSON.parse(generation)
  badGeneration.attempts[0].accepted.fingerprints.behavior = '0'.repeat(64)
  await assert.rejects(importRecordedRepair(JSON.stringify(badGeneration), original), /invalid_generation_report/)
  const badEvaluation = JSON.parse(original)
  badEvaluation.evaluation.diagnostic.sourceExecutionFingerprint = '0'.repeat(64)
  await assert.rejects(importRecordedRepair(generation, JSON.stringify(badEvaluation)), /generation_evidence_mismatch/)
})

test('challenge replay rejects modified materialized scenarios even with recomputed workload hashes', async () => {
  const changed = structuredClone(evidence)
  const suite = changed.plan.suites[3]
  suite.cases[0].scenario.provider.lookupMs++
  suite.workloadFingerprint = await digest({primary: suite.primary, cases: suite.cases})
  changed.plan.workloadFingerprint = await digest(changed.plan.suites)
  await assert.rejects(replayChallenge(JSON.stringify(changed), imported), /challenge_plan_mismatch/)
})

test('challenge replay rejects forged ranks, counts and result fingerprints', async () => {
  for (const mutate of [
    a => a.results[0].ranking[0].rank++,
    a => a.results[3].candidates[0].metrics.passed++,
    a => { a.resultsFingerprint = '0'.repeat(64) }
  ]) {
    const changed = structuredClone(evidence)
    mutate(changed)
    await assert.rejects(replayChallenge(JSON.stringify(changed), imported), /challenge_evidence_mismatch/)
  }
})

test('feedback is a bounded projection of one reduced failure, with no seed, results or other cases', async () => {
  const packet = await challengeFeedback(evidence, behavior)
  assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 16_384)
  assert.deepEqual(Object.keys(packet), ['schemaVersion', 'diagnosticFingerprint', 'diagnostic', 'failure'])
  assert.equal(packet.diagnostic.scenario.id, 'lost-lookup-501')
  assert.ok(packet.failure.supportingEventIds.length)
  assert.doesNotMatch(JSON.stringify(packet), /8675309|synthetic-fixture|fresh-1|ranking|workloadFingerprint|holdout/u)
})

test('offline file replay reads originals without rewriting either input', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cascade-recorded-'))
  const paths = ['generation.json', 'original.json', 'challenge.json'].map(name => join(folder, name))
  const inputs = [generation + '\r\n', original + '\r\n']
  try {
    await Promise.all(inputs.map((text, i) => writeFile(paths[i], text)))
    const copy = await importRecordedRepair(...inputs)
    const saved = await completeChallenge(copy, await freezeChallengePlan(copy, {drawSeed: () => plan.freshSeed}))
    await writeFile(paths[2], JSON.stringify(saved))
    const {stdout} = await promisify(execFile)(process.execPath, ['server/repair/challenge.mjs', 'replay', ...paths])
    assert.equal(JSON.parse(stdout).replayed, true)
    for (const [i, text] of inputs.entries()) assert.deepEqual(await readFile(paths[i]), Buffer.from(text))
  } finally { await Promise.all(paths.map(path => unlink(path).catch(() => {}))); await rmdir(folder) }
})
