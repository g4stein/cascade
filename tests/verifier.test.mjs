import {test} from 'node:test'
import assert from 'node:assert/strict'
import {verify} from '../verifier/verdict.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'

const [fresh, , stable, reconcile] = referencePolicies
const healthy = fixture('healthy')
const base = simulate(healthy, fresh)
const mutate = edit => {
  const copy = structuredClone(base)
  edit(copy.events)
  return verify(healthy, copy)
}
const has = (verdict, check) => {
  assert.notEqual(verdict.status, 'pass')
  assert.ok(verdict.violations.some(v => v.check === check), JSON.stringify(verdict.violations))
}
const find = (events, type) => events.find(e => e.type === type)
const remove = (events, type) => events.splice(events.findIndex(e => e.type === type), 1)

test('clean healthy evidence passes and completes the order', () => {
  const result = verify(healthy, base)
  assert.equal(result.status, 'pass')
  assert.equal(result.metrics.successfulOrders, 1)
  assert.equal(result.metrics.completionRate, 1)
})

test('wrong money and buyer association are independent findings', () => {
  has(mutate(e => { find(e, 'PaymentCommitted').payload.amountMinor++ }), 'PaymentAmount')
  has(mutate(e => { find(e, 'PaymentCommitted').entityId = 'someone' }), 'Associations')
})

test('missing committed charge and forged receipt cannot create a valid ticket', () => {
  has(mutate(e => remove(e, 'PaymentCommitted')), 'MissingCharge')
  has(mutate(e => { find(e, 'TicketIssued').chargeId = 'C99' }), 'MissingCharge')
  has(mutate(e => { find(e, 'ResponseReceived').chargeId = 'C99' }), 'Protocol')
})

test('duplicate ticket, duplicate event id, invalid parent and reordered events are detected', () => {
  has(mutate(e => e.splice(-1, 0, structuredClone(find(e, 'TicketIssued')))), 'DuplicateTicket')
  has(mutate(e => { e[2].eventId = e[1].eventId }), 'UniqueEventId')
  has(mutate(e => { find(e, 'TicketIssued').parentEventId = 'E99' }), 'Causality')
  has(mutate(e => { [e[3], e[4]] = [e[4], e[3]] }), 'EventOrdering')
})

test('malformed values are explicit schema findings; missing end is incomplete', () => {
  has(mutate(e => { e[2] = null }), 'EventSchema')
  has(mutate(e => { find(e, 'TicketIssued').virtualMs = '300' }), 'EventSchema')
  has(mutate(e => { find(e, 'ResponseReceived').payload.outcome = [] }), 'EventSchema')
  has(verify(healthy, null), 'EventSchema')
  const truncated = mutate(e => { e.pop() })
  assert.equal(truncated.status, 'incomplete')
  has(truncated, 'ExecutionComplete')
})

test('missing terminal outcome or rejecting every healthy order cannot pass', () => {
  has(mutate(e => remove(e, 'TicketIssued')), 'UnresolvedOrder')
  has(mutate(e => {
    find(e, 'SeatReserved').type = 'ReservationRejected'
    e.splice(3, e.length - 4)
    e.at(-1).eventId = 'E3'
    e.at(-1).sequence = 3
  }), 'SeatConflict')
})

test('retry budget and required acknowledgment apply independently of policy', () => {
  has(mutate(e => { find(e, 'PaymentRequested').attemptId = 3 }), 'RetryBudget')
  const lost = fixture('lost')
  const contract = {...lost, requirements: {...lost.requirements, requireAck: true}}
  has(verify(contract, simulate(contract, reconcile)), 'MissingAcknowledgment')
  const withoutAtomic = {...lost, provider: {...lost.provider, atomicKeys: false, lookup: false}}
  has(verify(withoutAtomic, simulate(withoutAtomic, stable)), 'DuplicateCharges')
})

test('deadline and resource limits are not successful repairs', () => {
  const late = {...healthy, requirements: {...healthy.requirements, deadlineMs: 299}}
  has(verify(late, simulate(late, fresh)), 'Deadline')
  for (const limits of [{...healthy.limits, maxEvents: 3}, {...healthy.limits, maxVirtualMs: 99}]) {
    const limited = {...healthy, limits}
    const result = verify(limited, simulate(limited, fresh))
    assert.equal(result.status, 'incomplete')
    assert.equal(result.metrics.executionComplete, false)
    has(result, 'ExecutionComplete')
    assert.ok(result.inconclusiveChecks.length)
  }
})

test('scheduler task evidence independently validates processed counts and event coverage', () => {
  assert.ok(base.taskLedger.length > 0)
  assert.ok(base.taskLedger.some(task => task.eventIds.length > 1))
  const forged = () => structuredClone(base)

  let copy = forged()
  copy.events.at(-1).payload.processed = 1000
  has(verify(healthy, copy), 'ExecutionIntegrity')

  copy = forged()
  copy.events.at(-1).payload.processed = -1
  has(verify(healthy, copy), 'EventSchema')

  copy = forged()
  copy.events.at(-1).payload.processed = 1.5
  has(verify(healthy, copy), 'EventSchema')

  copy = forged()
  copy.events.at(-1).payload.processed = healthy.limits.maxEvents + 1
  has(verify(healthy, copy), 'ExecutionIntegrity')

  copy = forged()
  delete copy.taskLedger
  has(verify(healthy, copy), 'ExecutionIntegrity')

  copy = forged()
  copy.taskLedger[0].eventIds = []
  has(verify(healthy, copy), 'ExecutionIntegrity')
})
