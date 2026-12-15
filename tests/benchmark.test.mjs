import {test} from 'node:test'
import assert from 'node:assert/strict'
import {enumeratePolicySpace, behaviorKey} from '../lab/policy-space.mjs'
import {runPolicyBenchmark} from '../lab/benchmark.mjs'

test('bounded policy enumeration derives 12 unique valid behavioral configurations', () => {
  const policies = enumeratePolicySpace()
  assert.equal(policies.length, 12)
  assert.equal(new Set(policies.map(behaviorKey)).size, 12)
  assert.ok(policies.every(policy => policy.keyMode === 'order' || policy.recovery === 'retry'))
})

test('benchmark evaluates all candidates against identical primary and 40 challenge workloads', async () => {
  const result = await runPolicyBenchmark()
  assert.equal(result.environments.length, 2)
  for (const environment of result.environments) {
    assert.equal(environment.candidates.length, 12)
    assert.equal(environment.challenges.length, 40)
    assert.ok(environment.candidates.every(candidate => candidate.completed === 41))
    assert.ok(environment.candidates.every(candidate => /^[a-f0-9]{64}$/.test(candidate.fingerprint)))
    assert.ok(environment.ranking.every(row => row.rank >= 1))
  }
  assert.deepEqual(result.environments[0].leaders, ['order-lookup-2'])
  assert.deepEqual(result.environments[1].leaders, ['order-retry-1'])
})
