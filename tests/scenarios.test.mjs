import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture, challengeFixtures} from '../scenarios/fixtures.mjs'
import {validateScenario} from '../scenarios/schema.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {verify} from '../verifier/verdict.mjs'

const [fresh, extended, stable, reconcile] = referencePolicies
const evaluate = (name, policy = stable) => {
  const run = simulate(typeof name === 'string' ? fixture(name) : name, policy)
  return {events: run.events, verdict: verify(run.scenario, run)}
}

test('validates version, units, identifiers, chronological order, ranges and resource limits', () => {
  const s = fixture('contention')
  const bad = [{schemaVersion: 99}, {timeUnit: 's'}, {seed: -1}, {buyerCount: 3},
    {seats: Array(1001).fill('B12')}, {orders: [{...s.orders[0], buyerId: 'bad key'}, s.orders[1]]},
    {orders: [{...s.orders[0], atMs: 1}, s.orders[1]]},
    {provider: {...s.provider, processMs: NaN}}, {client: {...s.client, retryBudget: 7}},
    {faults: [{type: 'drop', orderId: 'unknown', attempt: 1}]},
    {faults: [{type: 'execute', orderId: 'O42', attempt: 1}]},
    {limits: {...s.limits, maxEvents: 150001}}]
  for (const patch of bad) assert.throws(() => validateScenario({...s, ...patch}), /Invalid scenario/)
  assert.throws(() => fixture('last-ticket', {confirmationMs: '1000'}))
  assert.ok(Object.isFrozen(s.orders[0]))
})

test('full 100–3000 ms boundary domain uses the same Phase 2 logic', () => {
  for (let ms = 100; ms <= 3000; ms++) {
    const s = fixture('last-ticket', {confirmationMs: ms})
    const baseline = evaluate(s, fresh).verdict
    assert.equal(baseline.status, ms <= 1000 ? 'pass' : 'fail', `fresh at ${ms}`)
    assert.equal(baseline.metrics.committedCharges, ms <= 1000 ? 1 : 2)
    assert.equal(evaluate(s, stable).verdict.status, 'pass', `stable at ${ms}`)
  }
  const {events} = evaluate(fixture('last-ticket', {confirmationMs: 1001}), fresh)
  assert.deepEqual(events.filter(e => e.type === 'PaymentCommitted').map(e => e.virtualMs), [100, 1100])
  assert.equal(events.find(e => e.type === 'TicketIssued').virtualMs, 1001)
})

test('lost acknowledgment does not erase a charge; stable retry and lookup recover by distinct routes', () => {
  const {events, verdict} = evaluate('lost')
  assert.equal(verdict.status, 'pass')
  assert.equal(verdict.metrics.committedCharges, 1)
  assert.equal(events.find(e => e.type === 'ResponseLost').chargeId, events.find(e => e.type === 'PaymentReused').chargeId)
  const reconciled = evaluate('lost', reconcile)
  assert.equal(reconciled.verdict.status, 'pass')
  assert.equal(reconciled.events.find(e => e.type === 'LookupResult').payload.outcome, 'found')
  assert.equal(reconciled.verdict.metrics.retryCount, 0)
  assert.equal(evaluate('lost', extended).verdict.metrics.duplicateCharges, 1)
})

test('duplicate deliveries are observed without duplicating tickets', () => {
  const {events, verdict} = evaluate('duplicate')
  assert.equal(events.filter(e => e.type === 'ResponseReceived').length, 2)
  assert.equal(verdict.metrics.confirmedTickets, 1)
  assert.equal(verdict.status, 'pass')
})

test('worker restart invalidates old callback and timer, not order identity or ledger', () => {
  const {events, verdict} = evaluate('restart')
  assert.equal(verdict.status, 'pass')
  assert.equal(events.find(e => e.type === 'WorkerRestarted').virtualMs, 250)
  assert.equal(events.find(e => e.type === 'ResponseLost').payload.reason, 'restart')
  assert.deepEqual(events.filter(e => e.type === 'Timeout').map(e => e.virtualMs), [1250])
  assert.deepEqual(events.filter(e => e.type === 'PaymentRequested').map(e => e.payload.key), ['O42', 'O42'])
  assert.equal(events.find(e => e.type === 'PaymentReused').chargeId, 'C1')
  assert.equal(evaluate('restart', fresh).verdict.metrics.duplicateCharges, 1)
})

test('permanent decline releases the seat, never charges, and does not ticket', () => {
  const s = fixture('decline')
  const {events, verdict} = evaluate(s)
  assert.equal(verdict.status, 'pass')
  assert.equal(verdict.metrics.committedCharges, 0)
  assert.equal(verdict.metrics.confirmedTickets, 0)
  assert.equal(verdict.metrics.failedPayments, 1)
  assert.equal(events.find(e => e.type === 'ReservationReleased').virtualMs, 300)
  const next = {...s.orders[0], id: 'O43', buyerId: '043', atMs: 301}
  const rerun = evaluate({...s, buyerCount: 2, orders: [...s.orders, next]})
  assert.equal(rerun.verdict.status, 'pass')
  assert.equal(rerun.events.find(e => e.type === 'TicketIssued').orderId, 'O43')
})

test('temporary outage recovers; no retry budget yields an explicit unresolved outcome', () => {
  assert.equal(evaluate('unavailable').verdict.status, 'pass')
  const s = fixture('unavailable')
  const {events, verdict} = evaluate({...s, client: {...s.client, retryBudget: 0}})
  assert.equal(verdict.status, 'fail')
  assert.equal(verdict.metrics.retryCount, 0)
  assert.equal(verdict.metrics.unresolvedOrders, 1)
  assert.ok(events.some(e => e.type === 'RetryExhausted'))
})

test('inventory contention and seeded 1,000-buyer workloads account for every order', () => {
  const result = evaluate('contention').verdict
  assert.equal(result.metrics.rejectedReservations, 1)
  assert.equal(result.metrics.committedCharges, 1)
  for (const seed of [0, 42, 283]) {
    const s = fixture('flash-sale', {seed})
    assert.deepEqual(s, fixture('flash-sale', {seed}))
    const {verdict, events} = evaluate(s)
    assert.equal(verdict.status, 'pass')
    assert.deepEqual([verdict.metrics.totalOrders, verdict.metrics.confirmedTickets,
      verdict.metrics.rejectedReservations, verdict.metrics.unresolvedOrders], [1000, 100, 900, 0])
    assert.equal(new Set(events.filter(e => e.type === 'TicketIssued').map(e => e.seatId)).size, 100)
  }
  assert.notDeepEqual(fixture('flash-sale', {seed: 42}).orders, fixture('flash-sale', {seed: 43}).orders)
  assert.deepEqual(challengeFixtures(5), challengeFixtures(5))
  assert.notDeepEqual(challengeFixtures(5), challengeFixtures(6))
})
