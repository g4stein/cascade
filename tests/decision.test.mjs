import {test} from 'node:test'
import assert from 'node:assert/strict'
import {paretoFrontier, rankByObjective, explainRecommendation, explainParetoPair} from '../lab/decision.mjs'

const candidate = (policyId, p95, calls, extra = {}) => ({policyId, qualified: true, primaryStatus: 'pass',
  completionRate: 1, callsPerCompleted: calls, virtualP95Ms: p95, virtualP99Ms: p95 + 100,
  complexity: 1, completed: 41, eligible: 41, ...extra})

test('Pareto classification handles domination, non-domination and equivalent coordinates', () => {
  const a = candidate('a', 100, 2), b = candidate('b', 200, 3), c = candidate('c', 300, 1)
  const result = paretoFrontier([b, c, a])
  assert.deepEqual(result.frontier.map(row => row.policyId), ['a', 'c'])
  assert.deepEqual(result.dominated.map(row => row.policyId), ['b'])
  const equalA = candidate('equal-a', 150, 2), equalB = candidate('equal-b', 150, 2)
  const tied = paretoFrontier([equalA, equalB, b])
  assert.deepEqual(tied.frontier.map(row => row.policyId), ['equal-a', 'equal-b'])
  assert.equal(tied.groups.find(group => group.virtualP95Ms === 150).candidates.length, 2)
  assert.deepEqual(paretoFrontier([a]).frontier.map(row => row.policyId), ['a'])
})

test('Pareto output is permutation invariant, deterministic and excludes unavailable metrics', () => {
  const rows = [candidate('b', 200, 2), candidate('a', 100, 3), candidate('bad', null, 1,
    {callsPerCompleted: null}), candidate('outlier', 9000, 0.5)]
  const first = paretoFrontier(rows)
  const second = paretoFrontier([...rows].reverse())
  assert.deepEqual(first, second)
  assert.deepEqual(first.frontier.map(row => row.policyId), ['a', 'b', 'outlier'])
  assert.deepEqual(first.ineligible.map(row => row.candidate.policyId), ['bad'])
  assert.equal(paretoFrontier([]).frontier.length, 0)
})

test('objective profiles reuse one evidence set and apply distinct transparent orderings', () => {
  const fast = candidate('fast', 100, 2), efficient = candidate('efficient', 300, 1)
  const tied = candidate('tied', 300, 1)
  const operational = rankByObjective([fast, efficient, tied], 'operational')
  assert.deepEqual(operational.leaders, ['efficient', 'tied'])
  assert.deepEqual(operational.ranking.map(row => row.rank), [1, 1, 3])
  const experience = rankByObjective([fast, efficient, tied], 'experience')
  assert.deepEqual(experience.leaders, ['fast'])
  const budget = rankByObjective([fast, efficient, tied], 'budget', {latencyBudget: 250})
  assert.deepEqual(budget.leaders, ['fast'])
  assert.equal(budget.excluded.length, 2)
  const unmet = rankByObjective([fast, efficient], 'budget', {latencyBudget: 50})
  assert.equal(unmet.outcome, 'LATENCY_BUDGET_UNMET')
  assert.equal(rankByObjective([candidate('bad', 100, 1, {qualified: false})], 'operational').outcome,
    'NO_ELIGIBLE_REPAIR')
})

test('recommendations and Pareto explanations use measured differences without monetary claims', () => {
  const fast = candidate('fast', 100, 2), efficient = candidate('efficient', 300, 1)
  const text = explainRecommendation(efficient, [fast, efficient], 'operational')
  assert.match(text, /1\.00 provider calls/)
  assert.match(text, /fewer provider calls/)
  assert.match(text, /200 ms additional virtual p95/)
  assert.doesNotMatch(text, /saving|USD|money/i)
  assert.match(explainParetoPair(fast, efficient), /both can remain Pareto-optimal/)
  assert.match(explainParetoPair(fast, candidate('slow', 200, 3)), /fast dominates slow/)
})
