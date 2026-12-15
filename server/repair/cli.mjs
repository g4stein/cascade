import {randomUUID} from 'node:crypto'
import {mkdir, open, writeFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {referencePolicies} from '../../policies/schema.mjs'
import {fixture} from '../../scenarios/fixtures.mjs'
import {prepareRepairSource} from '../../lab/repair-diagnostic.mjs'
import {utf8Size} from '../../lab/repair-json.mjs'
import {configuration, excludeCredential} from './fireworks.mjs'
import {dryRun, evaluateGeneration, generateRepairs, generationOutcome, replayGeneration,
  GENERATION_BYTES, GENERATION_EVIDENCE_BYTES} from './generation.mjs'

const usage = `Usage: node server/repair/cli.mjs config|dry-run|generate|demo-offline|evaluate|replay
  config      [--model ID] [--timeout-ms N] [--max-output-tokens N]
  dry-run     [--perspective reliability|performance|efficiency | --all] [config options]
  generate    --live [--perspective reliability|performance|efficiency | --all] [config options]
  demo-offline
  evaluate    <generation-report>
  replay      <evaluated-report>`
const configOptions = {model: {type: 'string'}, 'timeout-ms': {type: 'string'}, 'max-output-tokens': {type: 'string'}}
const selection = {perspective: {type: 'string'}, all: {type: 'boolean'}}

async function read(path, maxBytes) {
  const file = await open(path, 'r')
  try {
    if (!(await file.stat()).isFile()) throw new Error('input_not_regular_file')
    const buffer = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const {bytesRead} = await file.read(buffer, length, buffer.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > maxBytes) throw new Error('artifact_too_large')
    return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(buffer.subarray(0, length))
  } finally { await file.close() }
}

async function save(kind, report, maxBytes) {
  excludeCredential(report)
  const text = `${JSON.stringify(report)}\n`
  if (utf8Size(text) > maxBytes) throw new Error('artifact_too_large')
  const path = `out/repair-${kind}-${randomUUID()}.json`
  await mkdir('out', {recursive: true})
  await writeFile(path, text, {flag: 'wx', mode: 0o600})
  return path
}

async function main([command, ...args]) {
  if (command === undefined || (command === '--help' && !args.length)) { console.log(usage); return }
  const fileCommand = ['evaluate', 'replay'].includes(command)
  if (!fileCommand && !['config', 'dry-run', 'generate', 'demo-offline'].includes(command)) throw new Error('usage')
  const {values, positionals} = parseArgs({args, allowPositionals: fileCommand, strict: true,
    options: {...(['config', 'dry-run', 'generate'].includes(command) ? configOptions : {}),
      ...(['dry-run', 'generate'].includes(command) ? selection : {}),
      ...(command === 'generate' ? {live: {type: 'boolean'}} : {})}})
  if ((fileCommand && positionals.length !== 1) || (values.all && values.perspective !== undefined)) throw new Error('usage')
  const number = name => values[name] === undefined ? undefined : /^\d+$/u.test(values[name]) ? Number(values[name]) : NaN
  const options = {model: values.model, timeoutMs: number('timeout-ms'), maxOutputTokens: number('max-output-tokens'),
    perspective: values.perspective, all: values.all, live: values.live}
  if (command === 'config') { console.log(JSON.stringify(configuration(options))); return }
  const source = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  if (command === 'dry-run') { console.log(JSON.stringify(dryRun(source, options))); return }
  if (fileCommand) {
    const replay = command === 'replay'
    const text = await read(positionals[0], replay ? GENERATION_EVIDENCE_BYTES : GENERATION_BYTES)
    const artifact = await (replay ? replayGeneration : evaluateGeneration)(text, source)
    const path = replay ? undefined : await save('evaluation', artifact, GENERATION_EVIDENCE_BYTES)
    console.log(JSON.stringify({path, ...generationOutcome(artifact)}))
    return
  }
  const offline = command === 'demo-offline'
  const {offlineDemoTransport} = offline ? await import('./offline-demo.mjs') : {}
  const controller = new AbortController()
  const abort = () => controller.abort()
  process.on('SIGINT', abort)
  try {
    const report = await generateRepairs(source, offline ? {live: true, all: true} : options,
      {transport: offlineDemoTransport, signal: controller.signal})
    if (report.mode === 'disabled') { console.log(JSON.stringify(report)); return }
    const path = await save('generation', report, GENERATION_BYTES)
    if (offline) {
      const artifact = await evaluateGeneration(JSON.stringify(report), source)
      const evaluatedPath = await save('evaluation', artifact, GENERATION_EVIDENCE_BYTES)
      console.log(JSON.stringify({path, evaluatedPath, ...generationOutcome(artifact)}))
    } else {
      console.log(JSON.stringify({path, origin: report.origin, requestsAttempted: report.requestsAttempted,
        attempts: report.attempts.map(({perspective, validation, error}) => ({perspective, validation, error}))}))
    }
    if (report.attempts.every(attempt => !attempt.accepted)) process.exitCode = 1
  } finally { process.removeListener('SIGINT', abort) }
}

const publicErrors = new Set(['missing_api_key', 'invalid_model', 'invalid_timeout', 'invalid_output_token_limit',
  'invalid_selection', 'request_budget', 'request_too_large', 'artifact_too_large', 'credential_detected',
  'invalid_generation_report', 'generation_evidence_mismatch', 'input_not_regular_file', 'usage'])
try { await main(process.argv.slice(2)) }
catch (error) {
  // Neither user-supplied filenames nor provider/transport exceptions are printable.
  const code = publicErrors.has(error.message) ? error.message : error.issue?.code ?? 'repair_command_failed'
  console.error(JSON.stringify({error: code}))
  if (code === 'usage' || error.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage)
  process.exitCode = 1
}
