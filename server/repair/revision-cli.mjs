import {randomUUID} from 'node:crypto'
import {mkdir, open, writeFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {canonical} from '../../simulation/trace.mjs'
import {CHALLENGE_BYTES} from '../../lab/repair-challenge.mjs'
import {readRepairJson, utf8Size} from '../../lab/repair-json.mjs'
import {completeRevision, freezeRevisionPlan, replayRevision, REVISION_EVIDENCE_BYTES}
  from '../../lab/repair-revision-evaluation.mjs'
import {excludeCredential} from './fireworks.mjs'
import {GENERATION_BYTES, GENERATION_EVIDENCE_BYTES} from './generation.mjs'
import {checkRevisionInput, dryRunRevision, generateRevision, importRevisionResponse, prepareRevision, readRevisionReport,
  REVISION_PACKET_BYTES, REVISION_REPORT_BYTES, REVISION_RESPONSE_BYTES} from './revision.mjs'

const usage = `Usage: node server/repair/revision-cli.mjs <command> <generation.json> <original-evaluation.json> <challenge-evaluation.json> [arguments]
  prepare
  validate <input.json>
  dry-run <input.json> [--model ID] [--timeout-ms N] [--max-output-tokens N]
  revise <input.json> --live [same options]   # one potentially billable request
  demo-offline <input.json>                   # scripted test double; never live
  import <input.json> <response.json>         # raw revision envelope, unauthenticated
  evaluate <revision-report.json>
  resume <revision-report.json> <saved-plan.json>
  replay <revision-evaluation.json>
New files are written only under ignored out/.`
const arity = new Map([['prepare', 0], ['validate', 1], ['dry-run', 1], ['revise', 1], ['demo-offline', 1],
  ['import', 2], ['evaluate', 1], ['resume', 2], ['replay', 1]])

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

async function save(kind, value, maxBytes) {
  excludeCredential(value)
  const text = canonical(value)
  if (utf8Size(text) > maxBytes) throw new Error('artifact_too_large')
  const path = `out/repair-revision-${kind}-${randomUUID()}.json`
  await mkdir('out', {recursive: true})
  await writeFile(path, text, {flag: 'wx', mode: 0o600})
  return path
}

async function loadOrFreezePlan(context, report) {
  const path = `out/repair-revision-plan-${report.revisionFingerprint}.json`
  await mkdir('out', {recursive: true})
  let file
  try { file = await open(path, 'wx', 0o600) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    return {path, plan: readRepairJson(await read(path, REVISION_EVIDENCE_BYTES), REVISION_EVIDENCE_BYTES)}
  }
  try {
    const plan = await freezeRevisionPlan(context, report)
    excludeCredential(plan)
    const text = canonical(plan)
    if (utf8Size(text) > REVISION_EVIDENCE_BYTES) throw new Error('artifact_too_large')
    await file.writeFile(text)
    await file.sync()
    return {path, plan}
  } finally { await file.close() }
}

async function main([command, ...args]) {
  if (!command || (command === '--help' && !args.length)) { console.log(usage); return }
  const settings = ['dry-run', 'revise'].includes(command)
  const {values, positionals: [generation, original, challenge, ...files]} = parseArgs({args, allowPositionals: true,
    options: {...(settings ? {model: {type: 'string'}, 'timeout-ms': {type: 'string'}, 'max-output-tokens': {type: 'string'}} : {}),
      ...(command === 'revise' ? {live: {type: 'boolean'}} : {})}})
  if (!generation || !original || !challenge || arity.get(command) !== files.length) throw new Error('usage')
  const context = await prepareRevision(await read(generation, GENERATION_BYTES),
    await read(original, GENERATION_EVIDENCE_BYTES), await read(challenge, CHALLENGE_BYTES))
  const fingerprint = context.packet.revisionInputFingerprint
  const print = object => console.log(JSON.stringify(object))
  if (command === 'prepare') {
    print({path: await save('input', context.packet, REVISION_PACKET_BYTES), revisionInputFingerprint: fingerprint})
    return
  }
  if (command === 'replay') {
    const result = await replayRevision(await read(files[0], REVISION_EVIDENCE_BYTES), context)
    print({replayed: true, resultsFingerprint: result.resultsFingerprint, newInferenceRequests: 0})
    return
  }
  if (command === 'evaluate' || command === 'resume') {
    const report = await readRevisionReport(await read(files[0], REVISION_REPORT_BYTES), context)
    const {plan, path: planPath} = command === 'resume' ? {
      plan: readRepairJson(await read(files[1], REVISION_EVIDENCE_BYTES), REVISION_EVIDENCE_BYTES)
    } : report.attempt.accepted ? await loadOrFreezePlan(context, report) : {plan: null}
    if (planPath) console.error(JSON.stringify({planPath}))
    const result = await completeRevision(context, report, plan)
    print({path: await save('evaluation', result, REVISION_EVIDENCE_BYTES), planPath,
      resultsFingerprint: result.resultsFingerprint, validation: report.attempt.validation,
      behaviorUnchanged: report.behaviorUnchanged, revisedBehavior: result.revisedBehavior,
      counterexampleResolved: result.selectedCounterexample?.resolved ?? null, newInferenceRequests: 0})
    return
  }
  checkRevisionInput(await read(files[0], REVISION_PACKET_BYTES), context)
  if (command === 'validate') { print({valid: true, revisionInputFingerprint: fingerprint}); return }
  const number = name => values[name] === undefined ? undefined : /^\d+$/u.test(values[name]) ? Number(values[name]) : NaN
  const options = {model: values.model, timeoutMs: number('timeout-ms'), maxOutputTokens: number('max-output-tokens')}
  if (command === 'dry-run' || (command === 'revise' && !values.live)) {
    print({revisionInputFingerprint: fingerprint, ...await dryRunRevision(context, options)})
    return
  }
  let report
  if (command === 'import') report = await importRevisionResponse(await read(files[1], REVISION_RESPONSE_BYTES), context)
  else {
    const controller = new AbortController()
    const abort = () => controller.abort()
    process.on('SIGINT', abort)
    try {
      let transport
      if (command === 'demo-offline') {
        const {mockCompletion} = await import('./offline-demo.mjs')
        // Deliberately unchanged behavior. This is not a model prediction.
        transport = () => mockCompletion(JSON.stringify({revisionInputFingerprint: fingerprint, proposal: {
          schemaVersion: 1, diagnosticFingerprint: context.packet.counterexample.diagnosticFingerprint,
          diagnosis: 'Scripted control: lookup finishes after the deadline.',
          supportingEventIds: context.packet.counterexample.failure.supportingEventIds,
          policy: context.packet.acceptedPolicy, explanation: 'Keep the original behavior as an offline control.',
          expectedBehavior: 'Prediction: the same deadline failure recurs.',
          assumptions: ['Use the recorded constraints.'], tradeoffs: ['Does not address the deadline.']
        }}), {model: 'offline-revision-control'})
      }
      report = await generateRevision(context, {...options, live: true}, {transport, signal: controller.signal})
    } finally { process.removeListener('SIGINT', abort) }
  }
  print({path: await save('report', report, REVISION_REPORT_BYTES), origin: report.origin,
    requestsAttempted: report.requestsAttempted, validation: report.attempt.validation, error: report.attempt.error,
    behaviorUnchanged: report.behaviorUnchanged})
  if (!report.attempt.accepted) process.exitCode = 1
}

const publicErrors = new Set(['usage', 'missing_api_key', 'invalid_model', 'invalid_timeout', 'invalid_output_token_limit',
  'request_too_large', 'artifact_too_large', 'credential_detected', 'input_not_regular_file',
  'invalid_generation_report', 'generation_evidence_mismatch', 'source_evidence_mismatch', 'challenge_plan_mismatch',
  'invalid_challenge_evidence', 'challenge_evidence_mismatch', 'revision_selection_mismatch', 'revision_packet_budget',
  'revision_input_mismatch', 'revision_report_mismatch', 'revision_plan_mismatch', 'revision_counterexample_mismatch',
  'revision_evidence_mismatch', 'invalid_revision_seed'])
try { await main(process.argv.slice(2)) }
catch (error) {
  console.error(JSON.stringify({error: publicErrors.has(error.message) ? error.message : error.issue?.code ?? 'revision_command_failed'}))
  if (error.message === 'usage' || error.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage)
  process.exitCode = 1
}
