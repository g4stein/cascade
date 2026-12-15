import {createHash, randomInt} from 'node:crypto'
import {canonical, digest, ENGINE_VERSION} from '../simulation/trace.mjs'
import {freeze, exact} from '../scenarios/schema.mjs'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {evaluateGeneration, replayGeneration} from '../server/repair/generation.mjs'
import {prepareRepairSource, requireRepairSource} from './repair-diagnostic.mjs'
import {BENCHMARK_SETTINGS} from './benchmark-core.mjs'
import {score, compareScore, runCandidate} from './runner.mjs'
import {enumeratePolicySpace, behaviorKey} from './policy-space.mjs'
import {readRepairJson, utf8Size} from './repair-json.mjs'
import {challengeSuites} from './repair-challenge-workloads.mjs'
import {regressionSource} from './regression.mjs'

export const CHALLENGE_BYTES = 8_000_000
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex')
const equal = (a, b) => canonical(a) === canonical(b)
const imports = new WeakSet(), evaluations = new WeakSet()

export async function importRecordedRepair(generationText, evaluationText, {source} = {}) {
  source ??= await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  requireRepairSource(source)
  // Never consult inference credentials or invoke the generation transport.
  const recomputed = await evaluateGeneration(generationText, source, {env: {}})
  const original = await replayGeneration(evaluationText, source, {env: {}})
  if (!equal(recomputed, original) || !original.evaluation || original.evaluation.comparison.challenges.length)
    throw new Error('source_evidence_mismatch')
  const recorded = original.generation.attempts.filter(a => a.accepted)
  const imported = freeze({scenario: source.scenario,
    sourceEvidence: {generationSha256: sha256(generationText), evaluationSha256: sha256(evaluationText),
      diagnosticFingerprint: source.diagnosticFingerprint,
      sourceExecutionFingerprint: source.diagnostic.sourceExecutionFingerprint,
      origin: original.generation.origin === 'live-provider' ? 'previously-recorded-response' : original.generation.origin,
      identityAuthenticated: false},
    proposals: await Promise.all(recorded.map(async (attempt, i) => {
      const {proposal, fingerprints, policy} = attempt.accepted
      if (fingerprints.proposal !== await digest(proposal) || fingerprints.behavior !== await digest(proposal.policy))
        throw new Error('source_evidence_mismatch')
      return {perspective: attempt.perspective, providerReportedModel: attempt.request.providerReportedModel,
        fingerprints, policy, behavior: behaviorKey(policy), primary: original.evaluation.results[i].primary}
    }))})
  imports.add(imported)
  return imported
}

function requireImport(imported) {
  if (!imports.has(imported)) throw new Error('validated_recorded_repair_required')
}

async function planForSeed(imported, seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('invalid_fresh_seed')
  const suites = await Promise.all(challengeSuites(imported.scenario, seed).map(async suite =>
    ({...suite, workloadFingerprint: await digest({primary: suite.primary, cases: suite.cases})})))
  return freeze({schemaVersion: 1, engineVersion: ENGINE_VERSION, sourceEvidence: imported.sourceEvidence,
    proposals: imported.proposals, proposalFreezeFingerprint: await digest(imported.proposals.map(p => p.fingerprints)),
    freshSeed: seed, suites, workloadFingerprint: await digest(suites)})
}

export async function freezeChallengePlan(imported, {drawSeed = () => randomInt(0x100000000)} = {}) {
  requireImport(imported)
  // Snapshot and fingerprint the accepted proposal set before asking for entropy.
  const fingerprint = await digest(imported.proposals.map(p => p.fingerprints))
  const plan = await planForSeed(imported, drawSeed(freeze({proposals: imported.proposals, fingerprint})))
  if (fingerprint !== plan.proposalFreezeFingerprint) throw new Error('proposal_freeze_mismatch')
  return plan
}

const policies = enumeratePolicySpace()
export const challengeReferences = freeze(Object.fromEntries(referencePolicies.map(p => [p.id, behaviorKey(p)])))
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
const finite = value => Number.isFinite(value) ? (value || 0) : null

// Incomplete runs were attempted, but are not pass/fail samples or ranked runs.
// Keep their partial trace identities and budget-stop reasons for inspection.
export function summarizeChallengeRun(run) {
  const {verdict, execution: {events, scenario}} = run
  const identity = {digest: run.digest, taskDigest: run.taskDigest}
  if (verdict.status === 'incomplete') return {...identity, status: 'skipped',
    reason: events.at(-1).payload.reason ?? 'incomplete'}
  const metrics = verdict.metrics
  if (!metrics || !['pass', 'fail'].includes(verdict.status)) throw new Error('invalid_execution')
  const arrived = new Map(scenario.orders.map(o => [o.id, o.atMs]))
  const charged = new Set(), ticketed = new Set(), latencies = []
  for (const e of events) {
    if (e.type === 'PaymentCommitted') charged.add(e.orderId)
    if (e.type === 'TicketIssued') {
      ticketed.add(e.orderId)
      latencies.push(e.virtualMs - arrived.get(e.orderId))
    }
  }
  return {...identity, status: verdict.status, completed: metrics.successfulOrders,
    eligible: metrics.completionDenominator, operations: metrics.providerCalls, duplicateCharges: metrics.duplicateCharges,
    missingReceipts: [...charged].filter(id => !ticketed.has(id)).length,
    deadlineFailures: verdict.violations.filter(v => v.check === 'Deadline').length, latencies,
    findings: verdict.violations.map(({check, orderId, eventIds}) => ({check, orderId, eventIds}))}
}

export function summarizeChallengeRows(rows) {
  const samples = rows.filter(row => row.status !== 'skipped')
  const completed = sum(samples, 'completed'), eligible = sum(samples, 'eligible'), operations = sum(samples, 'operations')
  const times = samples.flatMap(row => row.latencies).sort((a, b) => a - b)
  const percentile = p => times[Math.ceil(times.length * p) - 1] ?? null
  return {attempted: rows.length, passed: samples.filter(row => row.status === 'pass').length,
    failed: samples.filter(row => row.status === 'fail').length, skipped: rows.length - samples.length,
    skipReasons: Object.fromEntries([...new Set(rows.filter(row => row.status === 'skipped').map(row => row.reason))]
      .map(reason => [reason, rows.filter(row => row.reason === reason).length])),
    duplicateCharges: sum(samples, 'duplicateCharges'), missingReceipts: sum(samples, 'missingReceipts'),
    deadlineFailures: sum(samples, 'deadlineFailures'), completed, eligible, operations,
    completionRate: eligible ? completed / eligible : null, operationsPerCompleted: completed ? operations / completed : null,
    virtualP50Ms: percentile(.5), virtualP95Ms: percentile(.95), virtualP99Ms: percentile(.99), worstMs: times.at(-1) ?? null}
}

// The existing scorer only reads these metrics and ticket/arrival times. Keep
// that projection, not full candidate traces, across evaluation batches.
function scoreInput(run) {
  return {verdict: {metrics: run.verdict.metrics}, execution: {scenario: {orders: run.execution.scenario.orders},
    events: run.execution.events.filter(e => e.type === 'TicketIssued')}}
}

export async function evaluateChallengeSuite(suite) {
  const rankingInputs = new Map(policies.map(policy => [policy.id, []]))
  const results = new Map(policies.map(policy => [policy.id, []]))
  const workloads = [{caseId: `${suite.id}/primary`, scenario: suite.primary}, ...suite.cases]
  for (let offset = 0; offset < workloads.length; offset += BENCHMARK_SETTINGS.batchSize) {
    const batch = workloads.slice(offset, offset + BENCHMARK_SETTINGS.batchSize)
    if (policies.length * sum(batch.map(c => c.scenario.limits), 'maxEvents') > BENCHMARK_SETTINGS.aggregateEventBudget)
      throw new Error('challenge_event_budget')
    for (const {caseId, scenario} of batch) for (const policy of policies) {
      const run = await runCandidate(scenario, policy)
      const row = summarizeChallengeRun(run)
      results.get(policy.id).push({caseId, ...row})
      if (row.status !== 'skipped') rankingInputs.get(policy.id).push(scoreInput(run))
    }
  }
  const rawScores = new Map()
  const candidates = policies.map(policy => {
    const [primary, ...cases] = results.get(policy.id), metrics = summarizeChallengeRows(cases)
    const qualified = primary.status === 'pass' && metrics.passed === suite.cases.length
    const raw = score(rankingInputs.get(policy.id), policy)
    rawScores.set(policy.id, raw)
    return {policy, behavior: behaviorKey(policy), primary, cases, metrics, qualified, rank: null,
      score: raw.map(finite)}
  })
  const compareRank = (a, b) => compareScore(rawScores.get(a.policy.id), rawScores.get(b.policy.id))
  const eligible = candidates.filter(c => c.qualified).sort(compareRank)
  for (const [i, candidate] of eligible.entries()) candidate.rank = i &&
    compareRank(candidate, eligible[i - 1]) === 0 ? eligible[i - 1].rank : i + 1
  const leaders = eligible.filter(c => c.rank === 1)
  for (const candidate of candidates) candidate.differenceFromBest = leaders.map(leader => ({behavior: leader.behavior,
    rankGap: candidate.rank === null ? null : candidate.rank - 1,
    metrics: Object.fromEntries(Object.entries(candidate.metrics).filter(([key, value]) =>
      key !== 'skipReasons' && (typeof value === 'number' || value === null)).map(([key, value]) =>
      [key, value === null || leader.metrics[key] === null ? null : value - leader.metrics[key]]))}))
  return {id: suite.id, workloadFingerprint: suite.workloadFingerprint, candidates,
    ranking: eligible.map(({behavior, rank, score}) => ({behavior, rank, score})),
    leaders: leaders.map(c => c.behavior)}
}

function sameFinding(a, b) {
  return ['check', 'category', 'orderId', 'explanation'].every(key => a[key] === b[key])
}

async function reduceCase(run) {
  const reduction = run.counterexample
  if (!reduction || run.verdict.status !== 'fail') throw new Error('missing_failure_invariant')
  let reduced = await runCandidate(reduction.replay.scenario, reduction.replay.policy)
  let finding = reduced.verdict.violations.find(v => sameFinding(v, reduction.finding))
  // Do not accept a different failure merely because it has the same check name.
  if (!finding || reduced.verdict.status !== 'fail' || reduced.digest !== reduction.replay.digest) {
    reduced = run
    finding = reduction.finding
  }
  const byId = new Map(reduced.execution.events.map(e => [e.eventId, e]))
  const causal = new Set()
  const lastCitation = Math.max(-1, ...finding.eventIds.map(id => byId.get(id)?.sequence ?? -1))
  // Include the affected order's observed prefix (e.g. the lost response and
  // durable commit), then close over parent links from the prefix and citations.
  const context = finding.orderId ? reduced.execution.events.filter(e =>
    e.orderId === finding.orderId && (lastCitation < 0 || e.sequence <= lastCitation)) : []
  for (const id of [...finding.eventIds, ...context.map(e => e.eventId)]) {
    let event = byId.get(id)
    while (event && !causal.has(event.eventId)) {
      causal.add(event.eventId)
      event = byId.get(event.parentEventId)
    }
  }
  return {finding, originalFinding: reduction.finding, supportingEventIds: finding.eventIds,
    reduction: {...reduction.reduction, replayOrders: reduced.execution.scenario.orders.length},
    replay: {scenario: reduced.execution.scenario, policy: reduced.execution.policy, digest: reduced.digest},
    taskDigest: reduced.taskDigest, causalTrace: reduced.execution.events.filter(e => causal.has(e.eventId))}
}

async function selectedFailures(plan, results) {
  const failures = []
  const priority = ['targeted', 'historical', 'fresh-sampled']
  const suites = [...plan.suites].sort((a, b) => priority.indexOf(a.classification) - priority.indexOf(b.classification))
  for (const behavior of new Set(plan.proposals.map(p => p.behavior))) {
    // Prefer deliberate public assumption cases over exposing even one fresh case.
    for (const suite of suites) {
      const candidate = results.find(r => r.id === suite.id).candidates.find(c => c.behavior === behavior)
      const failed = [...candidate.cases, candidate.primary].find(row => row.status === 'fail')
      if (!failed) continue
      const scenario = suite.cases.find(c => c.caseId === failed.caseId)?.scenario ?? suite.primary
      const run = await runCandidate(scenario, candidate.policy)
      failures.push({behavior, caseId: failed.caseId, counterexample: await reduceCase(run)})
      break
    }
  }
  return failures
}

export async function completeChallenge(imported, plan) {
  requireImport(imported)
  const expected = await planForSeed(imported, plan?.freshSeed)
  if (!equal(expected, plan)) throw new Error('challenge_plan_mismatch')
  const results = []
  for (const suite of expected.suites) results.push(await evaluateChallengeSuite(suite))
  const failures = await selectedFailures(expected, results)
  const references = challengeReferences
  const artifact = freeze({schemaVersion: 1, plan: expected, references, results, failures,
    resultsFingerprint: await digest({references, results, failures}), newInferenceRequests: 0})
  evaluations.add(artifact)
  return artifact
}

export async function replayChallenge(text, imported) {
  const artifact = readRepairJson(text, CHALLENGE_BYTES)
  if (!exact(artifact, ['schemaVersion', 'plan', 'references', 'results', 'failures', 'resultsFingerprint',
    'newInferenceRequests']) || artifact.schemaVersion !== 1) throw new Error('invalid_challenge_evidence')
  const replayed = await completeChallenge(imported, artifact.plan)
  if (!equal(replayed, artifact)) throw new Error('challenge_evidence_mismatch')
  return replayed
}

export async function inspectChallengeCase(artifact, caseId, behavior) {
  if (!evaluations.has(artifact)) throw new Error('validated_challenge_required')
  const suite = artifact.plan.suites.find(s => caseId === `${s.id}/primary` || s.cases.some(c => c.caseId === caseId))
  const policy = policies.find(p => behaviorKey(p) === behavior)
  if (!suite || !policy) throw new Error('unknown_case_or_behavior')
  const scenario = suite.cases.find(c => c.caseId === caseId)?.scenario ?? suite.primary
  const run = await runCandidate(scenario, policy)
  return freeze({caseId, behavior, ...run, reduced: run.verdict.status === 'fail' ? await reduceCase(run) : null})
}

function failureFor(artifact, behavior) {
  if (!evaluations.has(artifact)) throw new Error('validated_challenge_required')
  const failure = artifact.failures.find(f => f.behavior === behavior)
  if (!failure) throw new Error('no_reproducible_failure')
  return failure.counterexample
}

export function challengeRegression(artifact, behavior) {
  return regressionSource({candidates: [{counterexample: failureFor(artifact, behavior), challengeRuns: [], qualifies: false}]},
    {exactFinding: true})
}

export async function challengeFeedback(artifact, behavior) {
  const {replay, finding} = failureFor(artifact, behavior)
  const source = await prepareRepairSource(replay.scenario, replay.policy)
  const {diagnostic} = source
  const visible = new Set(diagnostic.causalEvents.map(e => e.eventId))
  const packet = freeze({schemaVersion: 1, diagnosticFingerprint: source.diagnosticFingerprint, diagnostic,
    failure: {check: finding.check, orderId: finding.orderId, supportingEventIds: finding.eventIds.filter(id => visible.has(id))}})
  if (utf8Size(canonical(packet)) > 16_384) throw new Error('feedback_budget')
  return packet
}
