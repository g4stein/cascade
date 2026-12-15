import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {canonical, digest} from '../simulation/trace.mjs'
import {compare} from '../lab/runner.mjs'
import {replayEvidence} from '../lab/replay-core.mjs'
import {checkDiagnostic, DIAGNOSTIC_BYTES, prepareRepairSource} from '../lab/repair-diagnostic.mjs'
import {evaluateRepairs, replayRepair} from '../lab/repair-evaluation.mjs'
import {PROPOSAL_BYTES, validateRepairProposal} from '../lab/repair-proposal.mjs'

const scenario = fixture('last-ticket', {confirmationMs: 1001})
const source = await prepareRepairSource(scenario, referencePolicies[0])
const manual = name => readFileSync(new URL(`../lab/fixtures/repair/manual-${name}.json`, import.meta.url), 'utf8')
const stable = JSON.parse(manual('stable'))
const novel = manual('order-retry-2')
const entry = json => ({json, origin: 'manual-fixture'})
const validation = (code, path) => err => err.issue?.code === code && err.issue?.path === path
const accept = p => validateRepairProposal(JSON.stringify(p), source)

test('diagnostic derives from verified failure and only exposes projected primary evidence', async () => {
  const d = source.diagnostic
  assert.equal(d.schemaVersion, 1)
  assert.deepEqual(d.failure.violatedInvariants, [{check: 'DuplicateCharges', category: 'safety'}])
  assert.equal(d.observed.committedCharges, 2)
  assert.equal(d.observed.confirmedTickets, 1)
  assert.equal(d.observed.virtualP95Ms, 1001)
  assert.equal(d.scenario.client.retryBudget, 1)
  assert.equal(d.scenario.requirements.deadlineMs, 2500)
  assert.equal(await digest(d), source.diagnosticFingerprint)
  const trustedHoldout = {...fixture('lost', {seed: 391337}), id: 'private-workload'}
  const evaluated = await evaluateRepairs(source, [entry(manual('stable'))], {challenges: [trustedHoldout]})
  const packet = canonical(evaluated.diagnostic)
  assert.doesNotMatch(packet, /seed|391337|private-workload|challenge|leaders|credential|buyerId|runId/i)
  assert.equal(packet, canonical(d))
  assert.equal(d.sourceExecutionFingerprint, evaluated.comparison.candidates[0].digest)
  checkDiagnostic(packet, source)
  await assert.rejects(prepareRepairSource(scenario, referencePolicies[2]), validation('source_status', '$'))
  await assert.rejects(prepareRepairSource({...scenario, limits: {...scenario.limits, maxEvents: 1}},
    referencePolicies[0]), validation('source_status', '$'))
})

test('large incident diagnostics truncate events and findings deterministically', async () => {
  const flash = fixture('flash-sale')
  const big = await prepareRepairSource({...flash, provider: {...flash.provider, ackMs: 901}}, referencePolicies[0])
  const d = big.diagnostic
  assert.equal(d.causalEvents.length, 32)
  assert.equal(d.failure.findings.length, 8)
  assert.ok(d.omitted.findings > 0 && d.omitted.events > 0)
  assert.ok(Buffer.byteLength(canonical(d)) <= DIAGNOSTIC_BYTES)
  const ids = d.causalEvents.map(e => e.eventId)
  assert.deepEqual(ids, ids.slice().sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))))
  assert.ok(d.failure.findings.every(f => f.eventIds.every(id => ids.includes(id))))
  const hiddenId = Array.from({length: 33}, (_, i) => `E${i}`).find(id => !ids.includes(id))
  await assert.rejects(validateRepairProposal(JSON.stringify({...stable, supportingEventIds: [hiddenId],
    diagnosticFingerprint: big.diagnosticFingerprint}), big), validation('event_reference', '$.supportingEventIds[0]'))
})

test('proposal snapshots are immutable; formatting and descriptive changes do not redefine behavior', async () => {
  const first = await accept(stable)
  const reordered = Object.fromEntries(Object.entries(stable).reverse())
  reordered.diagnosis = ` ${stable.diagnosis} `
  reordered.supportingEventIds = stable.supportingEventIds.slice().reverse()
  const second = await accept(reordered)
  const rewritten = await accept({...stable, explanation: 'A different explanation.'})
  assert.deepEqual(first.fingerprints, second.fingerprints)
  assert.equal(first.fingerprints.behavior, rewritten.fingerprints.behavior)
  assert.notEqual(first.fingerprints.proposal, rewritten.fingerprints.proposal)
  assert.equal(first.policy.id, 'repair-order-retry-1')
  assert.equal(first.referenceEquivalent, 'stable')
  assert.throws(() => { first.policy.timeoutMultiplier = 4 }, TypeError)
  assert.throws(() => { first.proposal.supportingEventIds.push('E0') }, TypeError)
  assert.throws(() => { first.fingerprints.proposal = 'fake' }, TypeError)
  assert.throws(() => { source.diagnostic.scenario.provider.ackMs = 0 }, TypeError)
})

test('rejects extra fields, versions, invalid behavior, text and event citations', async () => {
  for (const [changes, code, path] of [
    [{schemaVersion: 2}, 'version', '$.schemaVersion'],
    [{score: 10}, 'unknown_field', '$'],
    [{verdict: 'pass'}, 'unknown_field', '$'],
    [{challengeSeed: 42}, 'unknown_field', '$'],
    [{challenges: []}, 'unknown_field', '$'],
    [{policy: {...stable.policy, run: 'return true'}}, 'unknown_field', '$.policy'],
    [{policy: {...stable.policy, timeoutMultiplier: '1'}}, 'policy', '$.policy.timeoutMultiplier'],
    [{policy: {...stable.policy, timeoutMultiplier: 5}}, 'policy', '$.policy.timeoutMultiplier'],
    [{policy: {...stable.policy, keyMode: 'attempt', recovery: 'lookup'}}, 'policy', '$.policy.recovery'],
    [{supportingEventIds: ['E9999']}, 'event_reference', '$.supportingEventIds[0]'],
    [{supportingEventIds: ['E4', 'E4']}, 'event_reference', '$.supportingEventIds'],
    [{supportingEventIds: []}, 'collection', '$.supportingEventIds'],
    [{diagnosis: 'a'.repeat(401)}, 'text', '$.diagnosis'],
    [{explanation: 'line\nbreak'}, 'text', '$.explanation'],
    [{assumptions: [123]}, 'type', '$.assumptions[0]'],
    [{tradeoffs: Array(5).fill('tradeoff')}, 'collection', '$.tradeoffs']
  ]) await assert.rejects(accept({...stable, ...changes}), validation(code, path))
  await assert.rejects(validateRepairProposal(manual('malformed'), source), validation('unknown_field', '$.policy'))
})

test('rejects malformed, oversized, deeply nested and ambiguous JSON', async () => {
  for (const [payload, code] of [['{"x":', 'json'], ['é'.repeat(PROPOSAL_BYTES / 2 + 1), 'size'],
    ['['.repeat(33) + '0' + ']'.repeat(33), 'depth'], ['{"x":1e400}', 'number'],
    ['{"policy":{"id":1,"\\u0069d":2}}', 'duplicate_field']])
    await assert.rejects(validateRepairProposal(payload, source), validation(code, '$'))
  // Key-like substrings within text are not parsed as object members.
  await accept({...stable, diagnosis: 'Literal JSON {"policy": "unknown"} is inert description.'})
})

test('origin is local metadata and imported models are unverified claims', async () => {
  const p = {...stable, modelClaim: {provider: 'Example', model: 'Demo'}}
  assert.equal((await accept(p)).provenance.origin, 'imported')
  assert.equal((await accept(p)).provenance.modelIdentityVerified, false)
  await assert.rejects(validateRepairProposal(JSON.stringify(p), source, {origin: 'manual-fixture'}),
    validation('provenance', '$.modelClaim'))
  await assert.rejects(validateRepairProposal(JSON.stringify(p), source, {origin: 'live'}),
    validation('provenance', '$'))
  await assert.rejects(accept({...stable, provenance: {origin: 'manual-fixture'}}), validation('unknown_field', '$'))
})

test('source mismatches reject stale proposals, edited diagnostics and fabricated contexts', async () => {
  const other = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1002}), referencePolicies[0])
  await assert.rejects(validateRepairProposal(manual('stable'), other), validation('source_mismatch', '$.diagnosticFingerprint'))
  assert.throws(() => checkDiagnostic(canonical(source.diagnostic), other), validation('source_mismatch', '$'))
  await assert.rejects(validateRepairProposal(manual('stable'), {...source}), validation('source', '$'))
})

test('reference equivalent and duplicate proposals do not get extra ranking entries', async () => {
  const edited = JSON.stringify({...JSON.parse(novel), diagnosis: 'Another diagnosis.'})
  const e = await evaluateRepairs(source, [entry(novel), entry(edited), entry(manual('stable')),
    entry(manual('ineffective'))])
  assert.equal(e.comparison.candidates.length, 5)
  assert.equal(e.accepted[0].referenceEquivalent, null)
  assert.deepEqual(e.results[0], e.results[1])
  assert.equal(e.comparison.ranking.filter(r => r.policyId === e.results[0].comparisonPolicyId).length, 1)
  assert.equal(e.results[2].comparisonPolicyId, 'stable')
  assert.equal(e.results[2].primary.status, 'pass')
  assert.equal(e.results[2].deltaFromFailure.duplicateCharges, -1)
  assert.equal(e.results[2].primary.confirmedTickets, 1)
  assert.equal(e.results[3].comparisonPolicyId, 'fresh')
  assert.equal(e.results[3].qualifiesOnEvaluation, false)
  assert.equal(e.results[3].counterexample.finding.check, 'DuplicateCharges')
  assert.equal(e.results[0].primary.providerCalls, 1)
  const original = await compare(scenario)
  assert.deepEqual(e.comparison.candidates.slice(0, 4), original.candidates)
  assert.deepEqual(e.comparison.leaders, original.leaders)
  assert.deepEqual((await replayEvidence(e.comparison)).ranking, e.comparison.ranking)
})

test('comparison preserves ties and a primary pass cannot override a failed evaluator holdout', async () => {
  const p = {...stable, policy: {keyMode: 'attempt', timeoutMultiplier: 3, recovery: 'retry'}}
  const primary = await evaluateRepairs(source, [entry(JSON.stringify(p))])
  assert.equal(primary.comparison.outcome, 'TIE')
  assert.deepEqual(primary.comparison.leaders, ['extended', 'repair-attempt-retry-3'])
  const withHoldout = await evaluateRepairs(source, [entry(JSON.stringify(p))], {challenges: [fixture('lost')]})
  assert.equal(withHoldout.results[0].primary.status, 'pass')
  assert.equal(withHoldout.results[0].qualifiesOnEvaluation, false)
  assert.equal(withHoldout.results[0].counterexample.finding.check, 'DuplicateCharges')
  assert.ok(withHoldout.comparison.candidates.at(-1).challengeRuns[0].verdict.violations.some(f => f.check === 'Deadline'))
})

test('repair replay independently recomputes the entire result and rejects tampering', async () => {
  const e = await evaluateRepairs(source, [entry(novel), entry(manual('ineffective'))])
  assert.equal(canonical(await replayRepair(JSON.stringify(e))), canonical(e))
  for (const tamper of [
    x => { x.results[0].primary.virtualP95Ms++ },
    x => { x.comparison.ranking[0].rank++ },
    x => { x.comparison.candidates[0].execution.taskLedger[0].type = 'fake' },
    x => { x.accepted[0].fingerprints.behavior = 'fake' },
    x => { x.accepted[0].provenance.modelIdentityVerified = true },
    x => { x.accepted[0].proposal.expectedBehavior = 'Edited prediction' }
  ]) {
    const copy = structuredClone(e)
    tamper(copy)
    await assert.rejects(replayRepair(JSON.stringify(copy)), validation('evidence_mismatch', '$'))
  }
  const copy = structuredClone(e)
  copy.diagnostic.observed.duplicateCharges = 0
  await assert.rejects(replayRepair(JSON.stringify(copy)), validation('source_mismatch', '$.diagnostic'))
})
