import {test} from 'node:test'
import assert from 'node:assert/strict'
import {paymentProvider} from '../providers/payment.mjs'
import {inventory} from '../providers/inventory.mjs'
import {validatePolicy, referencePolicies} from '../policies/schema.mjs'

test('atomic key reuses immutable charge and rejects conflicting request details', () => {
  const p = paymentProvider({atomicKeys: true, lookup: true})
  const o = {id: 'O42', buyerId: '042', seatId: 'B12', amountMinor: 500}
  const first = p.process('key', o)
  assert.equal(first.outcome, 'committed')
  assert.ok(Object.isFrozen(first.charge))
  assert.deepEqual(p.process('key', o), {outcome: 'reused', charge: first.charge})
  assert.equal(p.process('key', {...o, amountMinor: 501}).outcome, 'key-conflict')
  assert.equal(p.lookup(o.id).charge, first.charge)
})

test('inventory ownership is exclusive and release is owner-specific', () => {
  const i = inventory(['B12'])
  assert.ok(i.reserve('B12', 'one'))
  assert.equal(i.reserve('B12', 'two'), false)
  assert.throws(() => i.release('B12', 'two'))
  i.release('B12', 'one')
  assert.ok(i.reserve('B12', 'two'))
})

test('policy is a fixed declarative object, not an execution hook', () => {
  assert.ok(Object.isFrozen(validatePolicy(referencePolicies[0])))
  assert.throws(() => validatePolicy({...referencePolicies[0], verifier: 'ignore'}))
  assert.throws(() => validatePolicy({...referencePolicies[0], recovery: 'execute'}))
})
