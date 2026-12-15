import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {playback} from '../lab/playback.mjs'
import {currentFrameState} from '../src/views/incident.mjs'

test('current frame derives receipts, tickets and money only through the playback cursor', () => {
  const run = simulate(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  const controller = playback([run])
  const state = controller.reduce(controller.initial, {type: 'seek', ms: 500})
  const before = currentFrameState(run, state, null)
  assert.equal(before.charges.length, 1)
  assert.equal(before.tickets.length, 0)
  assert.equal(before.money, 2500)
  assert.equal(before.title, 'Payment in flight')

  const duplicate = currentFrameState(run, controller.reduce(state, {type: 'seek', ms: 1200}), null)
  assert.equal(duplicate.charges.length, 2)
  assert.equal(duplicate.tickets.length, 1)
  assert.equal(duplicate.money, 5000)
  assert.equal(duplicate.title, 'Charged twice')

  const stableRun = simulate(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[2])
  const stableController = playback([stableRun])
  const stable = currentFrameState(stableRun,
    stableController.reduce(stableController.initial, {type: 'seek', ms: 1200}), null)
  assert.equal(stable.charges.length, 1)
  assert.equal(stable.money, 2500)
})
