import {mkdir, open, writeFile} from 'node:fs/promises'
import {fixture} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {checkDiagnostic, DIAGNOSTIC_BYTES, prepareRepairSource} from './repair-diagnostic.mjs'
import {evaluateRepairs, REPAIR_EVIDENCE_BYTES, replayRepair} from './repair-evaluation.mjs'
import {reject, utf8Size} from './repair-json.mjs'
import {PROPOSAL_BYTES, validateRepairProposal} from './repair-proposal.mjs'

const usage = `Usage: node lab/repair.mjs diagnose
       node lab/repair.mjs validate <diagnostic> <proposal> [--manual-fixture]
       node lab/repair.mjs evaluate <diagnostic> <proposal> [--manual-fixture]
       node lab/repair.mjs replay <repair-evidence>`

async function read(path, maxBytes) {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const {bytesRead} = await file.read(buffer, length, buffer.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > maxBytes) reject('size', '$', `File exceeds ${maxBytes} UTF-8 bytes`)
    try { return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(buffer.subarray(0, length)) }
    catch { reject('encoding', '$', 'Expected UTF-8 JSON') }
  } finally { await file.close() }
}

async function write(path, value, maxBytes) {
  const json = `${JSON.stringify(value)}\n`
  if (utf8Size(json) > maxBytes) reject('size', '$', `Artifact exceeds ${maxBytes} UTF-8 bytes`)
  await mkdir('out', {recursive: true})
  await writeFile(path, json)
}

function summarize(evidence) {
  const {comparison} = evidence
  return {scope: comparison.challenges.length ? `${comparison.challenges.length} holdouts plus primary` : 'primary only',
    proposals: evidence.accepted.map((entry, i) => ({
      candidateId: entry.policy.id, provenance: entry.provenance,
      referenceEquivalent: entry.referenceEquivalent, ...evidence.results[i]})),
    references: comparison.candidates.filter(c => referencePolicies.some(ref => ref.id === c.policyId))
      .map(c => ({policyId: c.policyId, status: c.verdict.status, metrics: c.verdict.metrics})),
    ranking: comparison.ranking, outcome: comparison.outcome, leaders: comparison.leaders}
}

async function main([command, ...args]) {
  if (command === 'replay' && args.length === 1) {
    const replayed = await replayRepair(await read(args[0], REPAIR_EVIDENCE_BYTES))
    console.log(`Reproduced ${replayed.comparison.outcome}: ${replayed.comparison.leaders.join(', ') || 'none'}`)
    return
  }
  if (!(command === 'diagnose' && !args.length) &&
      !(['validate', 'evaluate'].includes(command) &&
        (args.length === 2 || (args.length === 3 && args[2] === '--manual-fixture')))) throw new Error(usage)
  const source = await prepareRepairSource(fixture('last-ticket', {confirmationMs: 1001}), referencePolicies[0])
  if (command === 'diagnose') {
    const path = 'out/last-ticket-diagnostic.json'
    await write(path, source.diagnostic, DIAGNOSTIC_BYTES)
    console.log(JSON.stringify({path, diagnosticFingerprint: source.diagnosticFingerprint, observed: source.diagnostic.observed}))
    return
  }
  checkDiagnostic(await read(args[0], DIAGNOSTIC_BYTES), source)
  const json = await read(args[1], PROPOSAL_BYTES)
  const origin = args[2] ? 'manual-fixture' : 'imported'
  if (command === 'validate') {
    console.log(JSON.stringify(await validateRepairProposal(json, source, {origin}), null, 2))
    return
  }
  const evidence = await evaluateRepairs(source, [{json, origin}])
  const entry = evidence.accepted[0]
  const path = `out/repair-${entry.fingerprints.proposal}-${origin}.json`
  await write(path, evidence, REPAIR_EVIDENCE_BYTES)
  console.log(JSON.stringify({path, ...summarize(evidence)}, null, 2))
}

try { await main(process.argv.slice(2)) }
catch (error) {
  console.error(JSON.stringify({error: error.issue ?? {code: 'repair_error', path: '$', message: error.message}}))
  process.exitCode = 1
}
