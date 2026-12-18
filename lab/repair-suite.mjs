import {freeze} from '../scenarios/schema.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {BENCHMARK_SETTINGS} from './benchmark-core.mjs'
import {score, compareScore, runCandidate} from './runner.mjs'
import {enumeratePolicySpace, behaviorKey} from './policy-space.mjs'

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

export function compareRepairSlots(result, originalBehavior, revisedBehavior) {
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
