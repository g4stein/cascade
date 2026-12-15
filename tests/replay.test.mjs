import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture, challengeFixtures} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {canonical, digest, executionDigest} from '../simulation/trace.mjs'
import {compare, runCandidate} from '../lab/runner.mjs'
import {replay} from '../lab/replay.mjs'
import {playback} from '../lab/playback.mjs'

const [fresh, , stable] = referencePolicies

test('ten repeated executions have equal digests; nested trace data is frozen', async () => {
  const s = fixture('restart', {seed: 7})
  const first = simulate(s, stable)
  const hash = await digest(first)
  assert.match(hash, /^[a-f0-9]{64}$/)
  for (let i = 0; i < 10; i++) assert.equal(await digest(simulate(s, stable)), hash)
  assert.notEqual(await digest(simulate(fixture('restart', {seed: 8}), stable)), hash)
  assert.throws(() => { first.events[0].payload.fake = true }, TypeError)
  assert.throws(() => first.events.push({}), TypeError)
  assert.equal(canonical({b: 1, a: 2}), canonical({a: 2, b: 1}))
})

test('replay recomputes evidence and rejects verdict or event tampering', async () => {
  const evidence = await compare(fixture(), referencePolicies, challengeFixtures(73, 4))
  const persisted = JSON.parse(JSON.stringify(evidence))
  assert.deepEqual(await replay(persisted), persisted)
  const changed = structuredClone(persisted)
  changed.candidates[0].verdict.status = 'pass'
  await assert.rejects(replay(changed), /Evidence mismatch/)
  const changedEvent = structuredClone(persisted)
  changedEvent.candidates[0].execution.events[3].virtualMs++
  await assert.rejects(replay(changedEvent), /Evidence mismatch/)
})

test('schema 4 exposes scheduler evidence while schema 3 remains explicitly replayable', async () => {
  const scenario = fixture('restart')
  const current = await compare(scenario, referencePolicies)
  assert.equal(current.schemaVersion, 4)
  assert.ok(current.candidates.every(c => c.execution.taskLedger.length > 0))
  assert.ok(current.candidates.every(c => /^[a-f0-9]{64}$/.test(c.taskDigest)))

  const legacy = await compare(scenario, referencePolicies, [], {schemaVersion: 3})
  assert.equal(legacy.schemaVersion, 3)
  assert.ok(legacy.candidates.every(c => !('taskLedger' in c.execution)))
  assert.ok(legacy.candidates.every(c => !('taskDigest' in c)))
  assert.ok(legacy.candidates.every(c => !c.verdict.passedChecks.some(check => check.check === 'ExecutionIntegrity')))
  assert.deepEqual(await replay(JSON.parse(JSON.stringify(legacy))), legacy)

  const earlierLegacy = JSON.parse(JSON.stringify(legacy))
  delete earlierLegacy.challengeSeed
  assert.deepEqual(await replay(earlierLegacy), earlierLegacy)
})

test('returns no acceptable repair when all candidates fail, and preserves real ties', async () => {
  const s = fixture('lost')
  const broken = {...s, provider: {...s.provider, atomicKeys: false, lookup: false}}
  assert.equal((await compare(broken)).outcome, 'NO_ACCEPTABLE_REPAIR')
  const evidence = await compare(fixture('healthy'), [fresh, {...fresh, id: 'equivalent'}])
  assert.equal(evidence.outcome, 'TIE')
  assert.deepEqual(evidence.ranking.map(r => r.rank), [1, 1])
})

test('held-out failure disqualifies an otherwise passing repair', async () => {
  const evidence = await compare(fixture(), referencePolicies, [fixture('lost')])
  const extended = evidence.candidates.find(c => c.policyId === 'extended')
  assert.equal(extended.verdict.status, 'pass')
  assert.equal(extended.challengeRuns[0].verdict.status, 'fail')
  assert.equal(extended.qualifies, false)
})

test('counterexample reduction re-executes an incident and retains its causal evidence', async () => {
  const s = fixture()
  const order = {...s.orders[0], id: 'extra', buyerId: 'other', seatId: 'B13'}
  const result = await runCandidate({...s, orders: [...s.orders, order], buyerCount: 2,
    seats: ['B12', 'B13'], seatCount: 2}, fresh)
  const c = result.counterexample
  assert.deepEqual(c.reduction, {trials: 1, originalOrders: 2, replayOrders: 1})
  assert.equal(c.finding.check, 'DuplicateCharges')
  assert.ok(c.causalChain.some(id => result.execution.events.find(e => e.eventId === id)?.type === 'Timeout'))
  assert.equal(await executionDigest(simulate(c.replay.scenario, c.replay.policy)), c.replay.digest)
})

test('pure timeline controls rewind, inspect and synchronize policy projections', () => {
  const s = fixture()
  const tracks = [simulate(s, fresh), simulate(s, stable)]
  const p = playback(tracks)
  const seek = p.reduce(p.initial, {type: 'seek', ms: 1150})
  assert.deepEqual(p.view(seek).map(t => t.charges.length), [2, 1])
  const firstCharge = tracks[0].events.find(e => e.type === 'PaymentCommitted')
  const inspect = p.reduce(seek, {type: 'inspect', eventId: firstCharge.eventId})
  assert.equal(p.view(inspect)[0].inspected.eventId, firstCharge.eventId)
  const back = p.reduce(inspect, {type: 'step', direction: -1})
  assert.equal(p.view(back)[0].charges.length, 0)
  const forward = p.reduce(back, {type: 'step', direction: 1})
  assert.equal(p.view(forward)[0].charges.length, 1)
  const play = p.reduce(forward, {type: 'play'})
  const tick = p.reduce(play, {type: 'advance', ms: 1050})
  const pause = p.reduce(tick, {type: 'pause'})
  assert.equal(p.reduce(pause, {type: 'advance', ms: 100}), pause)
  assert.deepEqual(p.view(pause).map(t => t.virtualMs), [1150, 1150])
  const selected = p.reduce(pause, {type: 'select', orderId: 'unknown', buyerId: '042'})
  assert.deepEqual(p.view(selected).map(t => t.selectedEvents.length), [0, 0])
})

test('switching policies preserves shared virtual time and projects each branch independently', () => {
  const s = fixture()
  const tracks = referencePolicies.map(policy => simulate(s, policy))
  const p = playback(tracks)
  let state = p.reduce(p.initial, {type: 'seek', ms: 1150})
  state = p.reduce(state, {type: 'select', policyId: 'stable'})
  const synchronized = p.view(state)
  assert.equal(state.policyId, 'stable')
  assert.deepEqual(synchronized.map(t => t.virtualMs), [1150, 1150, 1150, 1150])
  assert.deepEqual(synchronized.map(t => t.charges.length), [2, 1, 1, 1])
  state = p.reduce(state, {type: 'step', direction: -1})
  assert.ok(state.virtualMs <= 1150)
  assert.equal(p.view(state).find(t => t.policyId === 'stable').charges.length, 1)
})
