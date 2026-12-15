import {randomInt} from 'node:crypto'
import {canonical, digest, ENGINE_VERSION} from '../simulation/trace.mjs'
import {freeze} from '../scenarios/schema.mjs'
import {behaviorKey} from './policy-space.mjs'
import {challengeReferences, evaluateChallengeSuite, summarizeChallengeRows} from './repair-challenge.mjs'
import {sampledChallengeSuite} from './repair-challenge-workloads.mjs'
import {readRepairJson} from './repair-json.mjs'
import {EXPOSED_SEED, ORIGINAL_BEHAVIOR, SELECTED_CASE, readRevisionReport,
  requireRevisionReport} from '../server/repair/revision.mjs'
import {excludeCredential} from '../server/repair/fireworks.mjs'

export const REVISION_EVIDENCE_BYTES = 8_000_000
const equal = (a, b) => canonical(a) === canonical(b)
const freshDraw = () => {
  // One uniform draw over the uint32 space excluding the already exposed seed.
  const seed = randomInt(0xffffffff)
  return seed >= EXPOSED_SEED ? seed + 1 : seed
}

async function planForSeed(context, revision, freshSeed) {
  requireRevisionReport(revision, context)
  if (!revision.attempt.accepted) throw new Error('accepted_revision_required')
  if (!Number.isInteger(freshSeed) || freshSeed < 0 || freshSeed > 0xffffffff || freshSeed === EXPOSED_SEED)
    throw new Error('invalid_revision_seed')
  const {scenario: primary, challenge} = context
  const selected = challenge.plan.suites.find(s => s.id === 'targeted').cases.find(c => c.caseId === SELECTED_CASE)
  const suites = await Promise.all([
    {id: 'original-primary', classification: 'exposed', primary, cases: []},
    {id: 'selected-counterexample', classification: 'exposed', primary, cases: [selected]},
    ...challenge.plan.suites.filter(s => s.id !== 'fresh'),
    challenge.plan.suites.find(s => s.id === 'fresh'),
    sampledChallengeSuite(primary, freshSeed, 'unseen', 'unseen')
  ].map(async ({id, primary, cases}) => ({id, classification: id === 'unseen' ? 'unseen' : 'exposed',
    primary, cases, workloadFingerprint: await digest({primary, cases})})))
  return freeze({schemaVersion: 1, engineVersion: ENGINE_VERSION, revisionFingerprint: revision.revisionFingerprint,
    freshSeed, suites, workloadFingerprint: await digest(suites)})
}

export async function freezeRevisionPlan(context, revision, {drawSeed = freshDraw} = {}) {
  requireRevisionReport(revision, context)
  if (!revision.attempt.accepted) throw new Error('accepted_revision_required')
  // The report and all its binding fingerprints are immutable before entropy.
  const seed = drawSeed(revision)
  return planForSeed(context, revision, seed)
}

function comparison(result, originalBehavior, revisedBehavior) {
  const original = result.candidates.find(c => c.behavior === originalBehavior)
  const revised = result.candidates.find(c => c.behavior === revisedBehavior)
  const rows = candidate => candidate.cases.length ? candidate.cases : [candidate.primary]
  const transitions = {fixed: [], newlyBroken: [], unchangedPassing: [], unchangedFailing: [], withSkip: []}
  const everyBehaviorFails = []
  const before = rows(original), after = rows(revised)
  for (const [i, {caseId, status: from}] of before.entries()) {
    const {status: to} = after[i]
    if (from === 'skipped' || to === 'skipped') transitions.withSkip.push({caseId, from, to})
    else if (from === 'pass') transitions[to === 'pass' ? 'unchangedPassing' : 'newlyBroken'].push(caseId)
    else transitions[to === 'pass' ? 'fixed' : 'unchangedFailing'].push(caseId)
    if (result.candidates.every(c => rows(c)[i].status === 'fail')) everyBehaviorFails.push(caseId)
  }
  const summary = c => ({behavior: c.behavior, metrics: c.cases.length ? c.metrics : summarizeChallengeRows([c.primary]),
    qualified: c.qualified, rank: c.rank, primary: c.primary.status})
  return {id: result.id, original: summary(original), revised: summary(revised), transitions, everyBehaviorFails,
    references: Object.fromEntries(Object.entries(challengeReferences).map(([id, behavior]) =>
      [id, summary(result.candidates.find(c => c.behavior === behavior))])),
    exhaustiveLeaders: result.leaders.map(behavior => summary(result.candidates.find(c => c.behavior === behavior)))}
}

export async function completeRevision(context, revision, plan, env = process.env) {
  requireRevisionReport(revision, context)
  const results = [], paired = []
  let expected = null, selectedCounterexample = null, revisedBehavior = null
  if (revision.attempt.accepted) {
    expected = await planForSeed(context, revision, plan?.freshSeed)
    if (!equal(expected, plan)) throw new Error('revision_plan_mismatch')
    revisedBehavior = behaviorKey(revision.attempt.accepted.policy)
    for (const suite of expected.suites) {
      const result = await evaluateChallengeSuite(suite)
      results.push(result)
      paired.push({classification: suite.classification, ...comparison(result, ORIGINAL_BEHAVIOR, revisedBehavior)})
    }
    const rows = results.find(s => s.id === 'selected-counterexample').candidates
    const original = rows.find(c => c.behavior === ORIGINAL_BEHAVIOR).cases[0]
    const revised = rows.find(c => c.behavior === revisedBehavior).cases[0]
    const prior = context.challenge.results.find(s => s.id === 'targeted').candidates
      .find(c => c.behavior === ORIGINAL_BEHAVIOR).cases.find(c => c.caseId === SELECTED_CASE)
    if (!equal(prior, original) || !original.findings.some(f => f.check === 'Deadline'))
      throw new Error('revision_counterexample_mismatch')
    selectedCounterexample = {caseId: SELECTED_CASE, resolved: revised.status === 'pass',
      deadlineRemoved: revised.status === 'skipped' ? null : revised.deadlineFailures === 0, original, revised}
  } else if (plan !== null) throw new Error('revision_plan_mismatch')
  const payload = {schemaVersion: 1, engineVersion: ENGINE_VERSION, revision, plan: expected, revisedBehavior,
    references: challengeReferences, results, paired, selectedCounterexample, newInferenceRequests: 0}
  const artifact = freeze({...payload, resultsFingerprint: await digest(payload)})
  excludeCredential(artifact, env)
  return artifact
}

export async function replayRevision(text, context, env = process.env) {
  const artifact = readRepairJson(text, REVISION_EVIDENCE_BYTES)
  if (artifact?.schemaVersion !== 1 || !artifact.revision) throw new Error('revision_evidence_mismatch')
  const report = await readRevisionReport(canonical(artifact.revision), context, env)
  const replayed = await completeRevision(context, report, artifact.plan, env)
  if (!equal(replayed, artifact)) throw new Error('revision_evidence_mismatch')
  return replayed
}
