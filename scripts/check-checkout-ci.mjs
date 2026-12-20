import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdir, mkdtemp, readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {run} from 'node:test'
import {fileURLToPath} from 'node:url'

// Run from any directory. Use a fresh, ignored directory, with an explicit test
// file (not default node:test discovery) and preserve the output for inspection.
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const bad = 'examples/ticket-checkout/defective.mjs'
const fixed = 'examples/ticket-checkout/corrected.mjs'
const override = 'CASCADE_CHECKOUT_MODULE'
delete process.env[override]
await mkdir('out', {recursive: true})
const dir = await mkdtemp(join('out', 'checkout-ci-'))
const frozen = join(dir, 'boundary.json')
const regression = join(dir, 'checkout.regression.mjs')
const findings = ['DuplicateCharges', 'MissingReceipt']

function cli(code, ...args) {
  const result = spawnSync(process.execPath, ['server/checkout/cli.mjs', ...args, '--json'],
    {encoding: 'utf8', timeout: 20_000, windowsHide: true})
  if (result.error) throw result.error
  const diagnostics = `${args.join(' ')}\n${result.stdout}${result.stderr}`
  assert.equal(result.signal, null, diagnostics)
  assert.equal(result.status, code, diagnostics)
  assert.equal(result.stderr, '', diagnostics)
  const report = JSON.parse(result.stdout)
  assert.equal(report.schemaVersion, 1)
  assert.equal(report.command, args[0])
  assert.equal(report.status, code ? 'fail' : 'pass')
  return report
}

function executions(report, expected) {
  assert.equal(report.error, null)
  assert.equal(report.plannedExecutions, expected.length)
  assert.equal(report.executions, expected.length)
  assert.deepEqual(report.runs.map(row => [
    row.scenario.id, row.status, row.reason, row.findings.map(f => f.check)
  ]), expected.map(([id, fails]) => [id, fails ? 'fail' : 'pass', null, fails ? findings : []]))
}

const suite = ['normal', 'before-timeout', 'tied-with-timeout', 'after-timeout', 'delayed', 'lost', 'declined']
const failedCases = new Set(['after-timeout', 'delayed', 'lost'])
executions(cli(0, 'check', fixed), suite.map(id => [id, false]))
executions(cli(1, 'check', bad), suite.map(id => [id, failedCases.has(id)]))
console.log('Controlled faults: corrected 7/7; defective 4/7 (after-timeout, delayed, lost: DuplicateCharges + MissingReceipt)')

const sweepArgs = ['--timeout', '1000', '--from', '995', '--to', '1005', '--step', '1']
const samples = Array.from({length: 11}, (_, i) => 995 + i)
const sweep = cli(1, 'sweep', bad, ...sweepArgs, '--save', frozen)
executions(sweep, samples.map(ms => [`ack-${ms}`, ms > 1000]))
executions(cli(0, 'sweep', fixed, ...sweepArgs), samples.map(ms => [`ack-${ms}`, false]))
assert.deepEqual(sweep.sweep.transitions, [{from: {ms: 1000, status: 'pass'}, to: {ms: 1001, status: 'fail'}}])
assert.equal(sweep.saved, frozen)

const replay = cli(1, 'replay', bad, frozen)
executions(replay, [['ack-1001', true]])
const [boundary] = replay.runs
assert.equal(boundary.scenario.provider.firstAckMs, 1001)
assert.equal(boundary.scenario.timeoutMs, 1000)
assert.equal(boundary.receiptMs, 1001)
assert.deepEqual(boundary.ledger.map(charge => charge.virtualMs), [100, 1100])
console.log('Timing sweep: defective 6/11; corrected 11/11. At 1001 ms: receipt before second commit.')

assert.equal(cli(0, 'export', frozen, bad, '--out', regression).output, regression)
const original = await readFile(regression)
const testName = 'checkout must preserve business guarantees on the frozen scenario'

async function runRegression(fails) {
  const outcomes = [], summaries = []
  for await (const event of run({files: [regression], timeout: 20_000})) {
    if (event.type === 'test:pass' || event.type === 'test:fail') outcomes.push(event)
    if (event.type === 'test:summary' && event.data.file === undefined) summaries.push(event.data)
    if (event.type === 'test:stdout') process.stdout.write(event.data.message)
    if (event.type === 'test:stderr') throw new Error(event.data.message)
  }
  const message = (outcomes[0]?.data.details.error?.stack ?? 'Unexpected regression result')
  assert.deepEqual(outcomes.map(({type, data}) => [type, data.name, data.skip, data.todo]),
    [[fails ? 'test:fail' : 'test:pass', testName, undefined, undefined]], message)
  assert.equal(summaries.length, 1)
  const [{success, counts}] = summaries
  assert.equal(success, !fails)
  assert.deepEqual([counts.tests, counts.passed, counts.failed, counts.cancelled, counts.skipped, counts.todo],
    [1, fails ? 0 : 1, fails ? 1 : 0, 0, 0, 0])
  if (fails) {
    const error = outcomes[0].data.details.error
    assert.equal(error.failureType, 'testCodeFailure', message)
    const cause = error.cause
    assert.equal(cause?.code, 'ERR_ASSERTION', message)
    assert.equal(cause.actual, 'fail', message) // never accept an invalid execution
    assert.equal(cause.expected, 'pass', message)
    assert.equal(cause.message.split('\n')[0], boundary.findings.map(f => `${f.check}: ${f.explanation}`).join('; '))
  }
}

await runRegression(true)
console.log('Generated regression: defective failed with the duplicate-charge / missing-receipt assertion.')
process.env[override] = fixed
try {
  await runRegression(false)
} finally {
  delete process.env[override]
}
assert.deepEqual(await readFile(regression), original)
console.log(`Generated regression: corrected passed the same test file (${regression}).`)
