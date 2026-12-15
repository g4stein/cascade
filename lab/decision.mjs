import {fmtCallsPerOrder, fmtMs, plural} from '../src/ui/format.mjs'

const finite = value => typeof value === 'number' && Number.isFinite(value)
const policyId = candidate => candidate.policyId ?? candidate.policy?.id ?? candidate.behavior

export function candidateEligibility(candidate) {
  if (!candidate.qualified) return {eligible: false, reason: candidate.primaryStatus !== 'pass' ?
    'Primary execution failed.' : 'At least one required challenge failed.'}
  if (!finite(candidate.completionRate) || !finite(candidate.callsPerCompleted) ||
      !finite(candidate.virtualP95Ms) || !finite(candidate.virtualP99Ms))
    return {eligible: false, reason: 'Required metric is unavailable.'}
  return {eligible: true, reason: null}
}

const compareCoordinate = (a, b) => a.virtualP95Ms - b.virtualP95Ms ||
  a.callsPerCompleted - b.callsPerCompleted || a.complexity - b.complexity || policyId(a).localeCompare(policyId(b))

export function paretoFrontier(candidates) {
  const qualifying = [], ineligible = []
  for (const candidate of candidates) {
    const eligibility = candidateEligibility(candidate)
    if (eligibility.eligible) qualifying.push(candidate)
    else ineligible.push({candidate, reason: eligibility.reason})
  }
  const frontier = qualifying.filter(candidate => !qualifying.some(other => other !== candidate &&
    other.virtualP95Ms <= candidate.virtualP95Ms &&
    other.callsPerCompleted <= candidate.callsPerCompleted &&
    (other.virtualP95Ms < candidate.virtualP95Ms || other.callsPerCompleted < candidate.callsPerCompleted)))
  const frontierSet = new Set(frontier)
  const dominated = qualifying.filter(candidate => !frontierSet.has(candidate))
  const groups = []
  const byCoordinate = new Map()
  for (const candidate of [...qualifying].sort(compareCoordinate)) {
    const key = `${candidate.virtualP95Ms}|${candidate.callsPerCompleted}`
    if (!byCoordinate.has(key)) {
      const group = {virtualP95Ms: candidate.virtualP95Ms, callsPerCompleted: candidate.callsPerCompleted,
        candidates: [], frontier: false}
      byCoordinate.set(key, group)
      groups.push(group)
    }
    const group = byCoordinate.get(key)
    group.candidates.push(candidate)
    group.frontier ||= frontierSet.has(candidate)
  }
  for (const group of groups) group.candidates.sort((a, b) => a.complexity - b.complexity ||
    policyId(a).localeCompare(policyId(b)))
  return {qualifying: qualifying.sort(compareCoordinate), frontier: frontier.sort(compareCoordinate),
    dominated: dominated.sort(compareCoordinate), ineligible, groups}
}

const completionDescending = (a, b) => b.completionRate - a.completionRate
const callsAscending = (a, b) => a.callsPerCompleted - b.callsPerCompleted
const p95Ascending = (a, b) => a.virtualP95Ms - b.virtualP95Ms
const p99Ascending = (a, b) => a.virtualP99Ms - b.virtualP99Ms
const complexityAscending = (a, b) => a.complexity - b.complexity
const idAscending = (a, b) => policyId(a).localeCompare(policyId(b))

const comparators = {
  operational: [completionDescending, callsAscending, p95Ascending, complexityAscending],
  experience: [completionDescending, p95Ascending, p99Ascending, callsAscending, complexityAscending],
  budget: [callsAscending, p95Ascending, complexityAscending]
}

export const OBJECTIVES = Object.freeze({
  operational: {id: 'operational', label: 'Operational efficiency',
    description: 'Qualification, completion, calls per completed order, virtual p95, complexity.'},
  experience: {id: 'experience', label: 'Customer experience',
    description: 'Qualification, completion, virtual p95, virtual p99, calls per completed order, complexity.'},
  budget: {id: 'budget', label: 'Latency budget',
    description: 'Qualification and a maximum virtual p95, then calls per completed order, latency and complexity.'}
})

export function rankByObjective(candidates, profile = 'operational', {latencyBudget = null} = {}) {
  if (!Object.hasOwn(comparators, profile)) throw new Error(`Unknown objective profile: ${profile}`)
  const qualifying = [], excluded = []
  for (const candidate of candidates) {
    const eligibility = candidateEligibility(candidate)
    if (!eligibility.eligible) excluded.push({candidate, reason: eligibility.reason})
    else if (profile === 'budget' && finite(latencyBudget) && candidate.virtualP95Ms > latencyBudget)
      excluded.push({candidate, reason: `Virtual p95 exceeds the ${fmtMs(latencyBudget)} latency budget.`})
    else qualifying.push(candidate)
  }
  qualifying.sort((a, b) => {
    for (const comparator of comparators[profile]) {
      const result = comparator(a, b)
      if (result !== 0) return result
    }
    return idAscending(a, b)
  })
  let rank = 0
  const ranking = qualifying.map((candidate, index) => {
    const previous = qualifying[index - 1]
    if (index === 0 || comparators[profile].some(comparator => comparator(previous, candidate) !== 0)) rank = index + 1
    return {rank, candidate}
  })
  const leaders = ranking.filter(row => row.rank === 1).map(row => policyId(row.candidate))
  const outcome = leaders.length ? leaders.length > 1 ? 'TIE' : 'RECOMMENDED' :
    profile === 'budget' && finite(latencyBudget) ? 'LATENCY_BUDGET_UNMET' : 'NO_ELIGIBLE_REPAIR'
  return {profile, latencyBudget, qualifying, excluded, ranking, leaders, outcome}
}

export function candidateDifference(subject, comparison) {
  const calls = subject.callsPerCompleted - comparison.callsPerCompleted
  const p95 = subject.virtualP95Ms - comparison.virtualP95Ms
  const callPercent = comparison.callsPerCompleted ? (calls / comparison.callsPerCompleted) * 100 : null
  return {calls, callPercent, p95, qualificationChange: subject.qualified !== comparison.qualified}
}

export function explainRecommendation(candidate, alternatives, profile = 'operational', {latencyBudget = null} = {}) {
  const name = policyId(candidate)
  const parts = [
    `${name} is selected under ${OBJECTIVES[profile].label}: ${plural(candidate.completed, 'completed order')} of ${candidate.eligible}, ` +
    `${fmtCallsPerOrder(candidate.callsPerCompleted)} provider calls per completed order, virtual p95 ${fmtMs(candidate.virtualP95Ms)}, ` +
    `virtual p99 ${fmtMs(candidate.virtualP99Ms)}, complexity ${candidate.complexity}.`
  ]
  if (profile === 'budget') parts.push(`The measured virtual p95 is within the ${fmtMs(latencyBudget)} budget.`)
  const fastest = alternatives.filter(candidateEligibility).sort(p95Ascending)[0]
  if (fastest && policyId(fastest) !== name && candidate.virtualP95Ms > fastest.virtualP95Ms) {
    const difference = candidateDifference(candidate, fastest)
    if (difference.calls < 0)
      parts.push(`${name} requires ${fmtCallsPerOrder(Math.abs(difference.calls))} fewer provider calls per completed order than ${policyId(fastest)}, ` +
        `with ${fmtMs(difference.p95)} additional virtual p95 checkout latency.`)
  }
  return parts.join(' ')
}

export function explainParetoPair(a, b) {
  if (a.virtualP95Ms <= b.virtualP95Ms && a.callsPerCompleted <= b.callsPerCompleted &&
      (a.virtualP95Ms < b.virtualP95Ms || a.callsPerCompleted < b.callsPerCompleted))
    return `${policyId(a)} dominates ${policyId(b)}: no worse on calls or virtual p95 and strictly better on at least one.`
  if (b.virtualP95Ms <= a.virtualP95Ms && b.callsPerCompleted <= a.callsPerCompleted &&
      (b.virtualP95Ms < a.virtualP95Ms || b.callsPerCompleted < a.callsPerCompleted))
    return `${policyId(b)} dominates ${policyId(a)}: no worse on calls or virtual p95 and strictly better on at least one.`
  if (a.virtualP95Ms === b.virtualP95Ms && a.callsPerCompleted === b.callsPerCompleted)
    return `${policyId(a)} and ${policyId(b)} have equivalent measured coordinates.`
  return `${policyId(a)} differs from ${policyId(b)} by ${fmtMs(a.virtualP95Ms - b.virtualP95Ms)} virtual p95 and ` +
    `${fmtCallsPerOrder(a.callsPerCompleted - b.callsPerCompleted)} calls per completed order; both can remain Pareto-optimal.`
}
