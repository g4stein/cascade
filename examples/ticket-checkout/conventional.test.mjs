import {test} from 'node:test'
import assert from 'node:assert/strict'
import {startCheckout as defective} from './defective.mjs'
import {startCheckout as corrected} from './corrected.mjs'

function fakeCheckout(startCheckout) {
  const pending = new Map(), requests = [], tickets = [], failures = []
  let timer = 0
  startCheckout({id: 'example-order', amountMinor: 2500}, {
    timeoutMs: 1000,
    after(ms, fn) { assert.equal(ms, 1000); pending.set(++timer, fn); return timer },
    cancel(id) { pending.delete(id) },
    pay(key, reply) { requests.push({key, reply}) },
    issueReceipt(id) { tickets.push(id) }, fail(reason) { failures.push(reason) }
  })
  return {requests, tickets, failures, pending, timeout() {
    const [id, fn] = pending.entries().next().value
    pending.delete(id)
    fn()
  }}
}

for (const [name, start] of [['fresh key', defective], ['stable key', corrected]]) {
  test(`${name}: normal confirmation issues one receipt and cancels the timeout`, () => {
    const app = fakeCheckout(start)
    app.requests[0].reply({outcome: 'committed', chargeId: 'C1'})
    assert.deepEqual(app.tickets, ['C1'])
    assert.deepEqual(app.failures, [])
    assert.equal(app.requests.length, 1)
    assert.equal(app.pending.size, 0)
  })
  test(`${name}: permanent decline is surfaced without retry or receipt`, () => {
    const app = fakeCheckout(start)
    app.requests[0].reply({outcome: 'declined', chargeId: null})
    assert.deepEqual(app.failures, ['declined'])
    assert.deepEqual(app.tickets, [])
    assert.equal(app.requests.length, 1)
    assert.equal(app.pending.size, 0)
  })
  test(`${name}: no first response, second request confirms`, () => {
    const app = fakeCheckout(start)
    app.timeout()
    assert.equal(app.requests.length, 2)
    app.requests[1].reply({outcome: 'committed', chargeId: 'C1'})
    assert.deepEqual(app.tickets, ['C1'])
    assert.deepEqual(app.failures, [])
  })
  test(`${name}: response never arrives and retry budget is exhausted`, () => {
    const app = fakeCheckout(start)
    app.timeout()
    app.timeout()
    assert.equal(app.requests.length, 2)
    assert.deepEqual(app.failures, ['payment-unconfirmed'])
    assert.deepEqual(app.tickets, [])
    assert.equal(app.pending.size, 0)
  })
}
