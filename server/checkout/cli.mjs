import {readFile, writeFile, mkdir, stat} from 'node:fs/promises'
import {dirname, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {integer} from '../../simulation/scheduler.mjs'
import {checkoutCases, checkoutScenario, validateCheckoutScenario} from './scenario.mjs'
import {exitCode, runCheckouts} from './run.mjs'
import {checkoutRegressionSource, freezeFailure, readFailure} from './regression.mjs'

const usage = `CASCADE Developer Checkout v1 (trusted local ES modules only)
  check  <module> [--timeout 1000] [--save out/counterexample.json] [--json]
  sweep  <module> [--timeout 1000] [--from 995] [--to 1005] [--step 1] [--save out/boundary.json] [--json]
  replay <module> <frozen.json> [--json]
  export <frozen.json> <module> [--out out/checkout.regression.mjs] [--json]`
const args = process.argv.slice(2)
const json = args.includes('--json')

function parse() {
  const [command, ...rest] = args
  const names = {
    check: ['--timeout', '--save'], sweep: ['--timeout', '--from', '--to', '--step', '--save'],
    replay: [], export: ['--out']
  }
  if (!Object.hasOwn(names, command)) throw new Error(usage)
  const allowed = new Set([...names[command], '--json']), flags = new Map(), positional = []
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) { positional.push(token); continue }
    if (!allowed.has(token) || flags.has(token)) throw new Error(`Unknown or repeated option: ${token}`)
    if (token === '--json') { flags.set(token, true); continue }
    const value = rest[++i]
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${token}`)
    flags.set(token, value)
  }
  if (positional.length !== (['check', 'sweep'].includes(command) ? 1 : 2)) throw new Error(usage)
  return {command, positional, flags}
}

function int(flags, name, fallback, min, max) {
  const raw = flags.get(name) ?? String(fallback), value = Number(raw)
  if (!/^\d+$/.test(raw) || !integer(value, min, max)) throw new Error(`${name} requires an integer in ${min}..${max}`)
  return value
}

async function readJson(path) {
  const file = await stat(path)
  if (!file.isFile() || file.size > 32_768) throw new Error('Frozen JSON must be a local file no larger than 32 KiB')
  const data = await readFile(path)
  if (data.length > 32_768) throw new Error('Frozen JSON exceeds 32 KiB')
  return JSON.parse(data.toString('utf8'))
}

async function save(path, text) {
  const output = resolve(path), directory = dirname(output)
  await mkdir(directory, {recursive: true})
  await writeFile(output, text, {flag: 'wx'})
  return path
}

function timingSummary(sampling, runs) {
  const intervals = [], transitions = []
  for (const run of runs) {
    const ms = run.scenario.provider.firstAckMs
    const kinds = [...new Set([...(run.reason ? [run.reason.kind] : []), ...run.findings.map(f => f.check)])].sort()
    const prior = intervals.at(-1)
    if (prior?.status === run.status && prior.kinds.join() === kinds.join()) {
      prior.to = ms
      prior.executions++
    } else {
      if (prior && prior.status !== run.status)
        transitions.push({from: {ms: prior.to, status: prior.status}, to: {ms, status: run.status}})
      intervals.push({from: ms, to: ms, status: run.status, executions: 1, kinds})
    }
  }
  return {...sampling, lastTestedMs: runs.at(-1)?.scenario.provider.firstAckMs ?? null, intervals, transitions}
}

function display(report) {
  if (report.command === 'export') return console.log(`Regression written: ${report.output}`)
  console.log(`${report.status.toUpperCase()} | ${report.executions}/${report.plannedExecutions} executions | ${report.elapsedMs.toFixed(2)} ms wall-clock`)
  if (report.error) console.log(`${report.error.kind}: ${report.error.message}`)
  if (report.sweep) {
    const {timeoutMs, from, to, step, lastTestedMs, intervals, transitions} = report.sweep
    console.log(`First acknowledgment from request: ${from}..${to} virtual ms, step ${step}; timeout ${timeoutMs} ms; last tested ${lastTestedMs ?? 'none'}`)
    for (const row of intervals)
      console.log(`  ${row.from}..${row.to}: ${row.status} (${row.executions}) ${row.kinds.join(', ')}`)
    for (const {from: a, to: b} of transitions) console.log(`  Transition: ${a.ms} ${a.status} -> ${b.ms} ${b.status}`)
  } else for (const run of report.runs) {
    const {scenario, status, findings, reason, receiptMs} = run
    console.log(`  ${scenario.id}: ${status}${receiptMs !== null ? ` | receipt ${receiptMs} virtual ms` : ''}` +
      `${reason ? ` | ${reason.kind}: ${reason.message ?? ''}` : ''}${findings.length ? ` | ${findings.map(f => f.check).join(', ')}` : ''}`)
    if (run.events) {
      for (const e of run.events) {
        const notes = [e.payload.key, e.payload.outcome, e.chargeId].filter(Boolean).join(' ')
        console.log(`    ${e.virtualMs} ms ${e.eventId} ${e.type}${notes ? ` ${notes}` : ''}${e.parentEventId ? ` <- ${e.parentEventId}` : ''}`)
      }
      console.log(`    Ledger (${run.ledger.length} committed):`)
      for (const c of run.ledger) console.log(`      ${c.chargeId} ${c.amountMinor} minor units at ${c.virtualMs} ms (${c.key}; ${c.eventId})`)
      for (const f of findings) console.log(`    ${f.check}: ${f.explanation} [${f.eventIds.join(', ')}]`)
    }
  }
  if (report.counterexample) {
    console.log(`One-order counterexample: ${report.counterexample.scenario.id}; ${report.counterexample.observedChecks.join(', ')}`)
    if (report.saved) console.log(`Frozen scenario written: ${report.saved}`)
  }
}

async function main() {
  const {command, positional, flags} = parse()
  const modulePath = resolve(command === 'export' ? positional[1] : positional[0])
  if (!(await stat(modulePath)).isFile()) throw new Error('Checkout module must be a local file')
  if (command === 'export') {
    const frozen = readFailure(await readJson(positional[0]))
    const output = flags.get('--out') ?? 'out/checkout.regression.mjs'
    await save(output, checkoutRegressionSource(output, modulePath, frozen))
    return {schemaVersion: 1, command, status: 'pass', output}
  }
  let scenarios, sampling
  if (command === 'replay') {
    const frozen = await readJson(positional[1])
    scenarios = [Object.hasOwn(frozen ?? {}, 'observedChecks') ? readFailure(frozen).scenario : validateCheckoutScenario(frozen)]
  } else {
    const timeoutMs = int(flags, '--timeout', 1000, 2, 10_000)
    if (command === 'check') scenarios = checkoutCases(timeoutMs)
    else {
      const minimum = Math.min(100, timeoutMs - 1)
      const from = int(flags, '--from', Math.max(minimum, timeoutMs - 5), minimum, 50_000)
      const to = int(flags, '--to', timeoutMs + 5, from, 50_000)
      const step = int(flags, '--step', 1, 1, 50_000), size = Math.floor((to - from) / step) + 1
      if (size > 201) throw new Error('Sweep exceeds 201 executions; reduce range or increase step')
      sampling = {timeoutMs, from, to, step}
      scenarios = Array.from({length: size}, (_, i) => {
        const ms = from + i * step
        return checkoutScenario(`ack-${ms}`, timeoutMs, ms)
      })
    }
  }
  const report = await runCheckouts(pathToFileURL(modulePath), scenarios, {trace: command === 'replay'})
  const first = report.runs.find(run => run.status === 'fail')
  const counterexample = first ? freezeFailure(first) : null
  const saved = counterexample && flags.has('--save') ?
    await save(flags.get('--save'), `${JSON.stringify(counterexample, null, 2)}\n`) : null
  return {...report, command, ...(sampling ? {sweep: timingSummary(sampling, report.runs)} : {}), counterexample, saved}
}

if (!args.length || args.length === 1 && args[0] === '--help') console.log(usage)
else {
  try {
    const report = await main()
    if (json) console.log(JSON.stringify(report))
    else display(report)
    process.exitCode = exitCode(report.status)
  } catch (error) {
    if (json) console.log(JSON.stringify({schemaVersion: 1, status: 'invalid', error: {kind: 'input-or-io', message: error.message}}))
    else console.error(error.message)
    process.exitCode = 2
  }
}
