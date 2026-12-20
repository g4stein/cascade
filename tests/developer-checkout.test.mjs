import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {executeCheckout} from '../server/checkout/harness.mjs'
import {verifyCheckout} from '../server/checkout/verify.mjs'
import {checkoutCases, checkoutScenario} from '../server/checkout/scenario.mjs'
import {runCheckouts} from '../server/checkout/run.mjs'
import * as defective from '../examples/ticket-checkout/defective.mjs'
import * as corrected from '../examples/ticket-checkout/corrected.mjs'

const scenarios = checkoutCases(1000)
const fixture = id => scenarios.find(s => s.id === id)
const adapter = startCheckout => ({adapterVersion: 1, startCheckout})
function run(scenario, module) {
  const execution = executeCheckout(scenario, module)
  return {execution, ...verifyCheckout(scenario, execution)}
}
const types = run => run.findings.map(f => f.check)

test('deterministic payment traces; ack wins a tie and canceled timer cannot retry', () => {
  const tie = fixture('tied-with-timeout')
  const result = run(tie, defective)
  assert.deepEqual(result, run(tie, defective))
  assert.equal(result.status, 'pass')
  const events = result.execution.events
  assert.equal(events.find(e => e.type === 'ResponseReceived').virtualMs, 1000)
  assert.equal(events.find(e => e.type === 'TimerCancelled').virtualMs, 1000)
  assert.equal(events.filter(e => e.type === 'PaymentRequested').length, 1)
  assert.ok(!events.some(e => e.type === 'TimerFired'))
})

test('provider and event drain catches a second charge AFTER a successful receipt', () => {
  const result = run(fixture('after-timeout'), defective)
  assert.equal(result.receiptMs, 1001)
  assert.deepEqual(result.ledger.map(c => c.virtualMs), [100, 1100])
  assert.deepEqual(types(result), ['DuplicateCharges', 'MissingReceipt'])
  assert.equal(result.execution.events.at(-1).virtualMs, 1120)
})

test('lost acknowledgment leaves a charge behind; stable keys reuse it', () => {
  const lost = fixture('lost')
  const result = run(lost, corrected)
  const events = result.execution.events
  assert.equal(result.status, 'pass')
  assert.equal(result.ledger.length, 1)
  assert.equal(events.find(e => e.type === 'ResponseLost').chargeId, 'C1')
  assert.equal(events.find(e => e.type === 'PaymentReused').chargeId, 'C1')
  assert.ok(!events.some(e => e.type === 'ResponseReceived' && e.attemptId === 1))
  assert.ok(scenarios.every(s => run(s, corrected).status === 'pass'))
})

test('checkout sees only frozen public inputs, opaque timers and delivered lookup observations', () => {
  const result = run(fixture('lost'), adapter((order, api) => {
    assert.ok(Object.isFrozen(order) && Object.isFrozen(api))
    assert.deepEqual(Object.keys(api).sort(), ['after', 'cancel', 'fail', 'issueReceipt', 'lookup', 'now', 'pay',
      'supportsLookup', 'timeoutMs'])
    assert.deepEqual(Object.keys(order).sort(), ['amountMinor', 'buyerId', 'id', 'seatId'])
    assert.equal(api.now(), 0)
    const timer = api.after(200, () => {
      assert.equal(api.now(), 200)
      api.lookup(result => {
        assert.deepEqual(result, {outcome: 'found', chargeId: 'C1'})
        api.issueReceipt(result.chargeId)
      })
    })
    assert.deepEqual(Object.keys(timer), [])
    api.pay(order.id, () => assert.fail('dropped acknowledgment should not be delivered'))
  }))
  assert.equal(result.status, 'pass')
  assert.equal(result.receiptMs, 230)
})

test('verdict reports duplicated receipts, late completion and guessed charge identifiers', () => {
  const earlyDeadline = {...fixture('normal'), deadlineMs: 110}
  const result = run(earlyDeadline, adapter((order, api) => {
    api.issueReceipt('C1')
    api.pay(order.id, ({chargeId}) => {
      api.issueReceipt(chargeId)
      api.issueReceipt(chargeId)
    })
  }))
  assert.equal(result.status, 'fail')
  for (const type of ['DuplicateTicket', 'Deadline', 'UnconfirmedReceipt']) assert.ok(types(result).includes(type))
  assert.equal(run(fixture('normal'), adapter(() => {})).status, 'fail')
  const absent = run(fixture('normal'), adapter((order, api) => { api.pay(order.id, () => {}) }))
  assert.ok(types(absent).includes('MissingReceipt'))
  assert.ok(types(absent).includes('UnresolvedOrder'))
})

test('independent verifier fails closed on an omitted provider commit', () => {
  const s = fixture('normal')
  const original = executeCheckout(s, corrected)
  const mutated = structuredClone(original)
  // Keep the IDs and sequence intact but break the provider contract.
  mutated.events.find(e => e.type === 'PaymentCommitted').type = 'PaymentReused'
  assert.equal(verifyCheckout(s, mutated).status, 'invalid')
  assert.ok(verifyCheckout(s, mutated).findings.some(f => f.check === 'ExecutionIntegrity'))
})

test('malformed, throwing, asynchronous and unsupported adapters cannot pass', () => {
  const s = fixture('normal')
  assert.throws(() => executeCheckout(s, {adapterVersion: 2, startCheckout() {}}), /adapterVersion/)
  assert.throws(() => executeCheckout(s, {adapterVersion: 1}), /startCheckout/)
  assert.equal(run(s, adapter(() => { throw new Error('app error') })).reason.kind, 'adapter-error')
  assert.equal(run(s, adapter(async () => {})).reason.kind, 'unsupported-operation')
  assert.equal(run(s, adapter((order, api) => api.after(0, () => {}))).reason.kind, 'unsupported-operation')
  const noLookup = {...s, provider: {...s.provider, lookupMs: null}}
  const caught = run(noLookup, adapter((order, api) => { try { api.lookup(() => {}) } catch {} }))
  assert.equal(caught.status, 'invalid')
  assert.equal(caught.reason.kind, 'unsupported-operation')
})

test('timer insertion order, task/event budgets and virtual horizon are explicit', () => {
  const order = []
  const s = fixture('normal')
  const res = run(s, adapter((o, api) => {
    api.after(1, () => { order.push(1) })
    api.after(1, () => { order.push(2) })
    const canceled = api.after(50_000, () => assert.fail('canceled timer ran'))
    api.cancel(canceled)
    api.pay(o.id, ({chargeId}) => { api.issueReceipt(chargeId) })
  }))
  assert.deepEqual(order, [1, 2])
  assert.equal(res.status, 'pass')
  assert.equal(res.execution.events.at(-1).virtualMs, 120)
  const spin = adapter((o, api) => {
    function next() { api.after(1, next) }
    next()
  })
  assert.equal(run({...s, limits: {...s.limits, maxTasks: 4}}, spin).reason.kind, 'resource-limit')
  const spam = adapter((o, api) => { for (let i = 0; i < 1000; i++) api.issueReceipt('C1') })
  assert.match(run({...s, limits: {...s.limits, maxTasks: 4}}, spam).reason.message, /Trace/)
  assert.match(run({...s, limits: {...s.limits, maxVirtualMs: 2500}},
    adapter((o, api) => { api.after(2501, () => {}) })).reason.message, /duration/)
})

const out = fileURLToPath(new URL('../out/', import.meta.url))
const root = fileURLToPath(new URL('../', import.meta.url))
const cli = 'server/checkout/cli.mjs'
const first = 'examples/ticket-checkout/defective.mjs', fixed = 'examples/ticket-checkout/corrected.mjs'
async function temporary(t) {
  await mkdir(out, {recursive: true})
  const dir = await mkdtemp(join(out, 'checkout tests '))
  t.after(async () => {
    for (const name of await readdir(dir)) await unlink(join(dir, name))
    await rmdir(dir)
  })
  return dir
}
function node(args, overrides = {}) {
  // A subprocess here is a fresh CLI or node:test invocation, not a child test
  // file of the outer runner. No ambient configuration is needed.
  return spawnSync(process.execPath, args, {cwd: root, encoding: 'utf8', env: overrides})
}
function command(args, code) {
  const result = node([cli, ...args, '--json'])
  assert.equal(result.status, code, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

test('CLI sweep discovers boundary and one exported regression actually reruns both checkouts', async t => {
  const dir = await temporary(t)
  const scenario = join(dir, 'counterexample #1.json')
  const regression = join(dir, 'checkout regression.mjs')
  const result = command(['sweep', first, '--from', '999', '--to', '1001', '--save', scenario], 1)
  assert.equal(result.executions, 3)
  assert.deepEqual(result.runs.map(r => r.status), ['pass', 'pass', 'fail'])
  assert.deepEqual(result.sweep.transitions, [{from: {ms: 1000, status: 'pass'}, to: {ms: 1001, status: 'fail'}}])
  const replay = command(['replay', first, scenario], 1)
  assert.equal(replay.runs[0].ledger.length, 2)
  assert.equal(replay.runs[0].receiptMs, 1001)
  command(['export', scenario, first, '--out', regression], 0)
  const broken = node(['--test', regression], {CASCADE_CHECKOUT_MODULE: ''})
  assert.equal(broken.status, 1, broken.stdout + broken.stderr)
  assert.match(broken.stdout, /DuplicateCharges/)
  const repaired = node(['--test', regression], {CASCADE_CHECKOUT_MODULE: fixed})
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr)
  assert.doesNotMatch(await readFile(regression, 'utf8'), /digest/)
  assert.equal(command(['check', fixed], 0).executions, 7)
  command(['export', scenario, first, '--out', regression], 2) // no overwrites
})

test('outside registry code can run; sweep detects both directions, and invalid inputs exit 2', async t => {
  const dir = await temporary(t)
  const file = join(dir, 'outside registry.mjs')
  // Intentional nonmonotonic TEST fixture, not example business logic.
  await writeFile(file, `export const adapterVersion = 1
export function startCheckout(order, api) {
  api.pay(order.id, ({chargeId}) => {
    api.issueReceipt(chargeId)
    if (api.now() === api.timeoutMs) api.issueReceipt(chargeId)
  })
}`)
  const result = command(['sweep', file, '--from', '999', '--to', '1001'], 1)
  assert.deepEqual(result.runs.map(r => r.status), ['pass', 'fail', 'pass'])
  assert.equal(result.sweep.transitions.length, 2)
  command(['sweep', file, '--from', '900', '--to', '1101'], 2)
  const malformed = join(dir, 'malformed.mjs')
  await writeFile(malformed, 'export const adapterVersion = 0')
  assert.equal(command(['check', malformed], 2).error.kind, 'incompatible-adapter')
  const crashing = join(dir, 'crashing.mjs')
  await writeFile(crashing, 'export const adapterVersion = 1; export function startCheckout() { throw new Error() }')
  assert.equal(command(['check', crashing], 2).runs[0].reason.kind, 'adapter-error')
})

test('wall watchdog stops accidentally blocking local code without marking it successful', async t => {
  const dir = await temporary(t)
  const file = join(dir, 'blocking.mjs')
  await writeFile(file, 'export const adapterVersion = 1; export function startCheckout() { while (true) {} }')
  const report = await runCheckouts(pathToFileURL(file), [checkoutScenario('normal', 1000, 120)], {wallLimitMs: 300})
  assert.equal(report.status, 'invalid')
  assert.equal(report.error.kind, 'resource-limit')
  assert.equal(report.executions, 0)
})
