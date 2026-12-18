import {canonical, digest, ENGINE_VERSION} from '../simulation/trace.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {enumeratePolicySpace, behaviorKey} from './policy-space.mjs'
import {runCandidate} from './runner.mjs'
import {challengeReferences, compareRepairSlots, evaluateChallengeSuite, summarizeChallengeRun} from './repair-suite.mjs'

const legal = enumeratePolicySpace()
const equal = (a, b) => canonical(a) === canonical(b)
function requireMatch(matches, label) {
  if (!matches) throw new Error(`Evidence mismatch: ${label}`)
}

function policyFor(behavior) {
  const policy = legal.find(p => behaviorKey(p) === behavior)
  requireMatch(policy, 'unknown behavior')
  return policy
}

// Safe event projection: no payloads, buyer identifiers or run metadata.
export async function publicRun(scenario, policy) {
  const run = await runCandidate(scenario, policy)
  const events = run.execution.events.map(({eventId, parentEventId, virtualMs, type, orderId, chargeId, attemptId}) =>
    ({eventId, parentEventId, virtualMs, type, orderId, chargeId, attemptId}))
  return {events, row: summarizeChallengeRun(run), findings: run.verdict.violations.map(
    ({check, explanation, eventIds}) => ({check, explanation, eventIds}))}
}

export async function recordOpening(data) {
  const primary = data.suites.find(s => s.id === 'original-primary').primary
  const selected = data.suites.find(s => s.id === 'selected-counterexample').cases[0]
  const first = policyFor(data.recorded.first.behavior), revision = policyFor(data.recorded.revision.behavior)
  return {incident: await publicRun(primary, referencePolicies[0]), first: await publicRun(primary, first),
    counterexample: {caseId: selected.caseId, before: await publicRun(selected.scenario, first),
      after: await publicRun(selected.scenario, revision)}}
}

export async function verifyPublicHeader(data) {
  const {fingerprint, ...body} = data
  requireMatch(data.schemaVersion === 1 && data.engineVersion === ENGINE_VERSION, 'schema or engine')
  requireMatch(await digest(body) === fingerprint, 'public package SHA-256')
  requireMatch(equal(data.policies, legal) && equal(data.references, challengeReferences), 'legal policies or references')
  const opening = await recordOpening(data)
  requireMatch(equal(opening, data.opening), 'incident and counterexample traces')
  for (const [record, context] of [[data.recorded.first, opening.incident],
    [data.recorded.revision, opening.counterexample.before]]) {
    requireMatch(record.eventIds.every(id => context.events.some(event => event.eventId === id)), 'diagnostic citations')
  }
  return opening
}

export async function replayPublicSuite(data, suite) {
  requireMatch(await digest({primary: suite.primary, cases: suite.cases}) === suite.workloadFingerprint, `${suite.id} inputs`)
  const result = await evaluateChallengeSuite(suite)
  requireMatch(await digest(result) === suite.resultFingerprint, `${suite.id} results`)
  const first = data.recorded.first.behavior, revision = data.recorded.revision.behavior
  const paired = compareRepairSlots(result, first, revision)
  return {paired, candidates: result.candidates.map(({behavior, metrics, qualified, rank, primary}) =>
    ({behavior, metrics, qualified, rank, primary: primary.status})), cases: suite.cases.map(({caseId}, index) => ({caseId,
    before: result.candidates.find(c => c.behavior === first).cases[index],
    after: result.candidates.find(c => c.behavior === revision).cases[index]}))}
}

export async function verifyPublicExperiment(data, progress = () => {}) {
  progress('Checking package, incident and counterexample…')
  await verifyPublicHeader(data)
  const suites = []
  for (const [i, suite] of data.suites.entries()) {
    progress(`Replaying suite ${i + 1}/${data.suites.length}: ${suite.id}…`)
    const result = await replayPublicSuite(data, suite)
    suites.push({id: suite.id, classification: suite.classification, ...result})
  }
  return suites
}

export async function inspectPublicCase(data, caseId, expected) {
  const input = data.suites.find(s => s.id === 'unseen').cases.find(c => c.caseId === caseId)
  requireMatch(input && expected?.caseId === caseId, 'case selection')
  const {scenario} = input
  const before = await publicRun(scenario, policyFor(data.recorded.first.behavior))
  const after = await publicRun(scenario, policyFor(data.recorded.revision.behavior))
  requireMatch(equal({caseId, ...before.row}, expected.before) && equal({caseId, ...after.row}, expected.after), `${caseId} paired evidence`)
  return {caseId, scenario, before, after}
}
