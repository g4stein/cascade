import {simulate} from '../simulation/kernel.mjs'
import {ENGINE_VERSION, executionDigest, schedulerDigest} from '../simulation/trace.mjs'
import {freeze, validateScenario} from '../scenarios/schema.mjs'
import {complexity, referencePolicies, validatePolicy} from '../policies/schema.mjs'
import {verify} from '../verifier/verdict.mjs'
import {counterexample} from './counterexample.mjs'

export async function runCandidate(scenario, policy, {includeTaskLedger = true} = {}) {
  const simulation = simulate(scenario, policy)
  let verdict = verify(scenario, simulation)
  if (!includeTaskLedger) verdict = freeze({...verdict,
    passedChecks: verdict.passedChecks.filter(check => check.check !== 'ExecutionIntegrity'),
    failedChecks: verdict.failedChecks.filter(check => check.check !== 'ExecutionIntegrity'),
    inconclusiveChecks: verdict.inconclusiveChecks.filter(check => check.check !== 'ExecutionIntegrity')})
  const execution = includeTaskLedger ? simulation : Object.freeze({engineVersion: simulation.engineVersion,
    scenario: simulation.scenario, policy: simulation.policy, runId: simulation.runId, events: simulation.events})
  return {execution, verdict, digest: await executionDigest(simulation),
    ...(includeTaskLedger ? {taskDigest: await schedulerDigest(simulation)} : {}),
    counterexample: await counterexample(simulation, verdict)}
}

export function score(runs, policy) {
  const completion = runs.reduce((n, r) => n + r.verdict.metrics.successfulOrders, 0)
  const eligible = runs.reduce((n, r) => n + r.verdict.metrics.completionDenominator, 0)
  const calls = runs.reduce((n, r) => n + r.verdict.metrics.providerCalls, 0)
  const arrivals = new Map()
  const latencies = []
  for (const {execution} of runs) {
    arrivals.clear()
    for (const o of execution.scenario.orders) arrivals.set(o.id, o.atMs)
    for (const e of execution.events)
      if (e.type === 'TicketIssued') latencies.push(e.virtualMs - arrivals.get(e.orderId))
  }
  latencies.sort((a, b) => a - b)
  return [eligible ? -completion / eligible : 0, completion ? calls / completion : Infinity,
    latencies[Math.ceil(.95 * latencies.length) - 1] ?? Infinity, complexity(policy)]
}

// Return a shared first rank when all comparison criteria tie.
export function compareScore(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}

export async function compare(scenario, proposals = referencePolicies, challenges = [], metadata = {}) {
  if (!Array.isArray(proposals) || proposals.length > 16 || !Array.isArray(challenges) ||
      challenges.length > 32) throw new Error('Invalid comparison size')
  const primary = validateScenario(scenario), holdouts = challenges.map(validateScenario)
  const policies = proposals.map(validatePolicy)
  const schemaVersion = metadata.schemaVersion ?? 4
  if (![3, 4].includes(schemaVersion)) throw new Error('Unsupported evidence schema request')
  const includeTaskLedger = schemaVersion >= 4
  if (policies.length * [primary, ...holdouts].reduce((n, s) => n + s.limits.maxEvents, 0) > 3_000_000)
    throw new Error('Comparison exceeds the aggregate event budget')
  if (new Set(policies.map(p => p.id)).size !== policies.length) throw new Error('Duplicate candidate identifier')
  const candidates = []
  for (const policy of policies) {
    const result = await runCandidate(primary, policy, {includeTaskLedger})
    const challengeRuns = []
    if (result.verdict.status === 'pass') for (const challenge of holdouts)
      challengeRuns.push(await runCandidate(challenge, policy, {includeTaskLedger}))
    candidates.push({policyId: policy.id, ...result, challengeRuns,
      qualifies: result.verdict.status === 'pass' && challengeRuns.every(r => r.verdict.status === 'pass')})
  }
  const eligible = candidates.filter(c => c.qualifies).map(c => ({id: c.policyId,
    score: score([c, ...c.challengeRuns], c.execution.policy)})).sort((a, b) => compareScore(a.score, b.score))
  const leaders = eligible.filter(e => compareScore(e.score, eligible[0].score) === 0).map(e => e.id)
  let rank = 0
  const ranking = eligible.map((e, i) => {
    if (i === 0 || compareScore(e.score, eligible[i - 1].score) !== 0) rank = i + 1
    return {policyId: e.id, rank, score: e.score.map(n => Number.isFinite(n) ? (n || 0) : null)}
  })
  return freeze({schemaVersion, engineVersion: ENGINE_VERSION, challengeSeed: metadata.challengeSeed ?? null,
    scenario: primary, policies, challenges: holdouts,
    candidates, ranking, leaders, outcome: !leaders.length ? 'NO_ACCEPTABLE_REPAIR' : leaders.length === 1 ? 'WINNER' : 'TIE'})
}
