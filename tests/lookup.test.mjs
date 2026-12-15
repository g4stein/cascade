import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture, challengeFixtures} from '../scenarios/fixtures.mjs'
import {validateScenario} from '../scenarios/schema.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {verify} from '../verifier/verdict.mjs'
import {compare} from '../lab/runner.mjs'
import {executeOperation} from '../src/lab/operations.mjs'
import {buildScenario, defaultsForScenario} from '../src/lab/scenario-builder.mjs'

const reconcile = referencePolicies[3]

test('phase 2 scenario v1 migrates to explicit zero-latency lookup', () => {
  const current = fixture('healthy')
  const {lookupMs, ...legacyProvider} = current.provider
  assert.equal(lookupMs, 0)
  const migrated = validateScenario({...current, schemaVersion: 1, provider: legacyProvider})
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.provider.lookupMs, 0)
})

test('lookup result is scheduled at the configured virtual latency', () => {
  const scenario = fixture('slow-lookup')
  assert.equal(scenario.provider.lookupMs, 650)
  const run = simulate(scenario, reconcile)
  const events = run.events.filter(e => ['LookupRequested', 'LookupResult', 'TicketIssued'].includes(e.type))
  assert.deepEqual(events.map(e => [e.type, e.virtualMs, e.chargeId]), [
    ['LookupRequested', 1000, null],
    ['LookupResult', 1650, 'C1'],
    ['TicketIssued', 1650, 'C1']
  ])
  assert.equal(verify(scenario, run).status, 'pass')
})

test('a restart invalidates an in-flight lookup and a later lookup observes durable charge state', () => {
  const base = fixture('last-ticket', {confirmationMs: 1900, lookupMs: 300})
  const scenario = {
    ...base,
    client: {...base.client, timeoutMs: 500},
    faults: [{type: 'restart', orderId: 'O42', atMs: 600}]
  }
  const run = simulate(scenario, reconcile)
  assert.deepEqual(run.events.filter(e => e.type === 'LookupLost').map(e => [e.virtualMs, e.payload.reason]),
    [[800, 'restart']])
  assert.deepEqual(run.events.filter(e => e.type === 'LookupResult').map(e => [e.virtualMs, e.payload.outcome]),
    [[1400, 'found']])
  assert.equal(verify(scenario, run).status, 'pass')
})

test('nonzero lookup latency can remove reconciliation’s ranking advantage without changing rules', async () => {
  const primary = fixture('last-ticket', {confirmationMs: 1001, lookupMs: 0})
  const challenges = challengeFixtures(73, 8)
  const instant = await compare(primary, referencePolicies, challenges)
  const slow = await compare(primary, referencePolicies,
    challenges.map(s => ({...s, provider: {...s.provider, lookupMs: 700}})))
  assert.deepEqual(instant.leaders, ['reconcile'])
  assert.deepEqual(slow.leaders, ['stable'])
  const reconciliation = slow.candidates.find(c => c.policyId === 'reconcile')
  assert.equal(reconciliation.verdict.status, 'pass')
  assert.equal(reconciliation.challengeRuns.every(r => r.verdict.status === 'pass'), true)
})

test('seed 73 reproduces the documented primary winner and challenge reversal', async () => {
  const evidence = await compare(fixture('last-ticket', {confirmationMs: 1001, lookupMs: 0}),
    referencePolicies, challengeFixtures(73, 8))
  assert.deepEqual(evidence.candidates.find(c => c.policyId === 'extended').verdict.status, 'pass')
  assert.deepEqual(evidence.leaders, ['reconcile'])
  const extended = evidence.candidates.find(c => c.policyId === 'extended')
  assert.equal(extended.challengeRuns.filter(r => r.verdict.status === 'pass').length, 4)
})

test('evidence export round-trips through the browser-safe operation boundary', async () => {
  const scenario = buildScenario({...defaultsForScenario('last-ticket'), confirmationMs: 1001})
  const first = await executeOperation('compare', {scenario, policies: referencePolicies, challengeSeed: 73, challengeCount: 4})
  assert.equal(first.evidence.challengeSeed, 73)
  const persisted = JSON.parse(JSON.stringify(first.evidence))
  const replayed = await executeOperation('replay', {evidence: persisted})
  assert.deepEqual(replayed.evidence, persisted)
  persisted.candidates[0].verdict.status = 'pass'
  await assert.rejects(executeOperation('replay', {evidence: persisted}), /Evidence mismatch/)
  await assert.rejects(executeOperation('replay', {evidence: {schemaVersion: 2, engineVersion: '2.0.0'}}),
    /Unsupported evidence schema/)
})
