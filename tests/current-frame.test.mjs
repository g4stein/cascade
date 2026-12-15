import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {simulate} from '../simulation/kernel.mjs'
import {playback} from '../lab/playback.mjs'
import {currentFrameState} from '../src/views/incident.mjs'
import {renderInspector} from '../src/ui/inspector.mjs'
import {runCandidate} from '../lab/runner.mjs'

test('current frame derives receipts, tickets and money only through the playback cursor', () => {
  const run = simulate(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  const controller = playback([run])
  const state = controller.reduce(controller.initial, {type: 'seek', ms: 500})
  const before = currentFrameState(run, state, null)
  assert.equal(before.charges.length, 1)
  assert.equal(before.tickets.length, 0)
  assert.equal(before.money, 2500)
  assert.equal(before.title, 'Awaiting confirmation')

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

test('timeout boundary tie and stable key preserve the recorded event order', () => {
  const traces = [999, 1000, 1001].map(ms => ({
    ms,
    fresh: simulate(fixture('last-ticket', {confirmationMs: ms}), referencePolicies[0]),
    stable: simulate(fixture('last-ticket', {confirmationMs: ms}), referencePolicies[2])
  }))

  for (const {ms, fresh, stable} of traces) {
    const freshController = playback([fresh])
    const stableController = playback([stable])
    const freshFrame = currentFrameState(fresh,
      freshController.reduce(freshController.initial, {type: 'seek', ms}), null)
    const stableFrame = currentFrameState(stable,
      stableController.reduce(stableController.initial, {type: 'seek', ms}), null)
    assert.equal(freshFrame.tickets.length, 1, `${ms} ms fresh ticket`)
    assert.equal(stableFrame.tickets.length, 1, `${ms} ms stable ticket`)
    assert.equal(freshFrame.charges.length, 1, `${ms} ms fresh charge`)
    assert.equal(stableFrame.charges.length, 1, `${ms} ms stable charge`)
    assert.equal(freshFrame.money, 2500)
    assert.equal(stableFrame.money, 2500)
  }

  const fresh = traces[2].fresh
  const controller = playback([fresh])
  const atElevenHundred = controller.reduce(controller.initial, {type: 'seek', ms: 1100})
  const duplicate = currentFrameState(fresh, atElevenHundred, null)
  assert.equal(duplicate.charges.length, 2)
  assert.equal(duplicate.tickets.length, 1)
  assert.equal(duplicate.money, 5000)
  assert.equal(duplicate.title, 'Charged twice')

  const atOneThousand = controller.reduce(atElevenHundred, {type: 'seek', ms: 1000})
  const timeout = currentFrameState(fresh, atOneThousand, null)
  assert.equal(timeout.charges.length, 1)
  assert.equal(timeout.tickets.length, 0)
  assert.equal(timeout.title, 'Acknowledgment late')

  let sameTime = controller.reduce(atOneThousand, {type: 'step', direction: -1})
  assert.equal(fresh.events[sameTime.clip].type, 'Timeout')
  sameTime = controller.reduce(sameTime, {type: 'step', direction: 1})
  assert.equal(fresh.events[sameTime.clip].type, 'PaymentRequested')

  const stable = traces[2].stable
  const stableController = playback([stable])
  const stableFrame = currentFrameState(stable,
    stableController.reduce(stableController.initial, {type: 'seek', ms: 1100}), null)
  assert.equal(stableFrame.charges.length, 1)
  assert.equal(stableFrame.tickets.length, 1)
  assert.equal(stableFrame.money, 2500)
  assert.match(stableFrame.detail, /reused charge C1/)
})

test('exact event clipping hides later events even when their virtual time is identical', () => {
  const execution = simulate(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  const controller = playback([execution])
  const inspect = id => controller.reduce(controller.initial, {type: 'inspect', eventId: id})
  assert.equal(currentFrameState(execution, controller.initial, null).visible.length, 0)
  assert.equal(currentFrameState(execution, inspect('E6'), null).visible.at(-1).type, 'Timeout')
  assert.equal(currentFrameState(execution, inspect('E8'), null).tickets.length, 0)
  assert.equal(currentFrameState(execution, inspect('E9'), null).tickets.length, 1)
  assert.equal(currentFrameState(execution,
    controller.reduce(inspect('E10'), {type: 'step', direction: -1}), null).charges.length, 1)
  assert.equal(currentFrameState(execution, inspect('E10'), null).charges.length, 2)
})

test('inspector cannot select a future tie or expose its finding as current', async () => {
  const scenario = fixture('last-ticket', {confirmationMs: 1001})
  const candidate = await runCandidate(scenario, referencePolicies[0])
  const {execution} = candidate
  const controller = playback([execution])
  const clip = controller.reduce(controller.initial, {type: 'inspect', eventId: 'E4'})
  const markup = selectedEventId => renderInspector({execution, candidate, scenario, playbackState: clip, selectedEventId})
  assert.match(markup('E5'), /Select a recorded event/)
  assert.doesNotMatch(markup('E4'), /data-event-id="E5"|finding-block/)
  assert.match(markup('E4'), /FULL-RUN VERDICT/)
})
