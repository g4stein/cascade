import {randomUUID} from 'node:crypto'
import {mkdir, open, writeFile} from 'node:fs/promises'
import {GENERATION_BYTES, GENERATION_EVIDENCE_BYTES} from './generation.mjs'
import {CHALLENGE_BYTES, challengeFeedback, challengeRegression, completeChallenge, freezeChallengePlan,
  importRecordedRepair, inspectChallengeCase, replayChallenge} from '../../lab/repair-challenge.mjs'
import {readRepairJson, utf8Size} from '../../lab/repair-json.mjs'

const usage = `Usage: node server/repair/challenge.mjs <command> <generation.json> <original-evaluation.json> [arguments]
  challenge
  resume <plan.json>
  replay <challenge-evaluation.json>
  inspect <challenge-evaluation.json> <case-id> <behavior>
  regression <challenge-evaluation.json> <behavior>
  feedback <challenge-evaluation.json> <behavior>
All outputs are new files under ignored out/. Behavior format: order/lookup/2.`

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

async function save(kind, value, extension = 'json') {
  const text = extension === 'json' ? `${JSON.stringify(value)}\n` : value
  if (utf8Size(text) > CHALLENGE_BYTES) throw new Error('artifact_too_large')
  const path = `out/repair-challenge-${kind}-${randomUUID()}.${extension}`
  await mkdir('out', {recursive: true})
  await writeFile(path, text, {flag: 'wx', mode: 0o600})
  return path
}

async function main([command, generation, original, ...args]) {
  if (command === undefined || command === '--help') { console.log(usage); return }
  const arity = new Map([['challenge', 0], ['resume', 1], ['replay', 1], ['inspect', 3], ['regression', 2], ['feedback', 2]])
  if (!generation || !original || arity.get(command) !== args.length) throw new Error('usage')
  const imported = await importRecordedRepair(await read(generation, GENERATION_BYTES),
    await read(original, GENERATION_EVIDENCE_BYTES))
  if (command === 'challenge' || command === 'resume') {
    const plan = command === 'challenge' ? await freezeChallengePlan(imported) : readRepairJson(await read(args[0], CHALLENGE_BYTES), CHALLENGE_BYTES)
    // Save the first draw before any workloads execute; use resume after an interruption.
    const planPath = command === 'challenge' ? await save('plan', plan) : undefined
    if (planPath) console.error(JSON.stringify({planPath, freshSeed: plan.freshSeed}))
    const result = await completeChallenge(imported, plan)
    const path = await save('evaluation', result)
    console.log(JSON.stringify({path, planPath, freshSeed: plan.freshSeed, workloadFingerprint: plan.workloadFingerprint,
      resultsFingerprint: result.resultsFingerprint, newInferenceRequests: result.newInferenceRequests,
      suites: result.results.map(suite => ({id: suite.id, leaders: suite.leaders})),
      failures: result.failures.map(({behavior, caseId}) => ({behavior, caseId}))}))
    return
  }
  const result = await replayChallenge(await read(args[0], CHALLENGE_BYTES), imported)
  if (command === 'replay') {
    console.log(JSON.stringify({replayed: true, resultsFingerprint: result.resultsFingerprint, newInferenceRequests: 0}))
  } else if (command === 'inspect') {
    const inspected = await inspectChallengeCase(result, args[1], args[2])
    console.log(JSON.stringify({path: await save('case', inspected), status: inspected.verdict.status,
      finding: inspected.reduced?.finding ?? null}))
  } else if (command === 'regression') {
    console.log(JSON.stringify({path: await save('regression', challengeRegression(result, args[1]), 'mjs')}))
  } else {
    console.log(JSON.stringify({path: await save('feedback', await challengeFeedback(result, args[1]))}))
  }
}

const publicErrors = new Set(['usage', 'invalid_generation_report', 'generation_evidence_mismatch', 'source_evidence_mismatch',
  'input_not_regular_file', 'artifact_too_large', 'invalid_fresh_seed', 'challenge_plan_mismatch', 'challenge_event_budget',
  'invalid_challenge_evidence', 'challenge_evidence_mismatch', 'unknown_case_or_behavior', 'no_reproducible_failure', 'feedback_budget'])
try { await main(process.argv.slice(2)) }
catch (error) {
  console.error(JSON.stringify({error: publicErrors.has(error.message) ? error.message : error.issue?.code ?? 'challenge_command_failed'}))
  if (error.message === 'usage') console.error(usage)
  process.exitCode = 1
}
