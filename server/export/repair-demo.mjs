import {readFile, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {prepareRevision, readRevisionReport, ORIGINAL_BEHAVIOR} from '../repair/revision.mjs'
import {replayRevision} from '../../lab/repair-revision-evaluation.mjs'
import {enumeratePolicySpace, behaviorKey} from '../../lab/policy-space.mjs'
import {canonical, digest, ENGINE_VERSION} from '../../simulation/trace.mjs'
import {validateScenario} from '../../scenarios/schema.mjs'
import {recordOpening, verifyPublicExperiment} from '../../lab/repair-public.mjs'

// Pin the five reviewed files in argument order. New records require code review,
// especially any free text. No private file paths or byte hashes enter the dataset.
const reviewed = [
  '43e0cbaedab01f6866c8fdb340a694f5451ed6adb1e020fcb9b7a7098fe5dff4',
  '1bd0f17d6a150830ac3e6507d73eec054b0f3d82f3cf506c04ca543ddc1e82a7',
  'ef951d60b927fab01ed2629a97c1e1d7b9533df54f8164f094b47a9d880c05bf',
  '62a28dd581fc7612bfc3e7661c594b667aa2d933023c40fb2c4e7c513a63bdf0',
  '5749813ae72c3089cd14d6f829cd26d62938180439ae275179406649734b395f'
]
export const privateResultFingerprint = '13262a5b33872b60a280daba5e18830442a01737605eec7b009b6d96b75f0773'
const pick = (data, names) => Object.fromEntries(names.split(' ').map(key => [key, data[key]]))

export function publicScenario(s) {
  const faults = {unavailable: 'atMs endMs', restart: 'orderId atMs', decline: 'orderId',
    drop: 'orderId attempt', delay: 'orderId attempt delayMs', duplicate: 'orderId attempt delayMs'}
  return validateScenario({
    ...pick(s, 'schemaVersion id description seed timeUnit buyerCount seatCount'), seats: [...s.seats],
    orders: s.orders.map(o => pick(o, 'id buyerId atMs seatId amountMinor')),
    provider: pick(s.provider, 'processMs ackMs retryAckMs atomicKeys lookup lookupMs'),
    client: pick(s.client, 'timeoutMs retryBudget'), requirements: pick(s.requirements, 'deadlineMs requireAck'),
    faults: s.faults.map(f => pick(f, `type ${faults[f.type]}`)), limits: pick(s.limits, 'maxVirtualMs maxEvents')
  })
}

export function publicNarrative(attempt) {
  const {proposal, policy} = attempt.accepted
  return {behavior: behaviorKey(policy), modelLabel: attempt.request.providerReportedModel,
    diagnosis: proposal.diagnosis, assumptions: [...proposal.assumptions], eventIds: [...proposal.supportingEventIds]}
}

export async function exportPublicExperiment(files) {
  if (files.length !== reviewed.length) throw new Error('Five evidence files required')
  const texts = await Promise.all(files.map(async (file, i) => {
    const bytes = await readFile(file)
    if (createHash('sha256').update(bytes).digest('hex') !== reviewed[i]) throw new Error(`Unreviewed evidence file ${i + 1}`)
    return bytes.toString('utf8')
  }))
  const context = await prepareRevision(...texts.slice(0, 3), {env: {}})
  const report = await readRevisionReport(texts[3], context, {})
  const revision = await replayRevision(texts[4], context, {})
  if (revision.resultsFingerprint !== privateResultFingerprint ||
      canonical(report) !== canonical(revision.revision)) throw new Error('Revision binding mismatch')
  const generation = JSON.parse(texts[0])
  if (generation.origin !== 'live-provider' || report.origin !== 'live-provider') throw new Error('Expected recorded provider responses')
  const first = generation.attempts.find(a => a.accepted && behaviorKey(a.accepted.policy) === ORIGINAL_BEHAVIOR)
  const suites = await Promise.all(revision.plan.suites.map(async (s, i) => ({
    id: s.id, classification: s.id.startsWith('historical-') ? 'historical' : s.classification,
    primary: publicScenario(s.primary), cases: s.cases.map(c => ({caseId: c.caseId, scenario: publicScenario(c.scenario)})),
    workloadFingerprint: s.workloadFingerprint, resultFingerprint: await digest(revision.results[i])
  })))
  const body = {schemaVersion: 1, engineVersion: ENGINE_VERSION, policies: enumeratePolicySpace(),
    references: revision.references, recorded: {first: publicNarrative(first), revision: publicNarrative(report.attempt)}, suites}
  body.opening = await recordOpening(body)
  const data = {...body, fingerprint: await digest(body)}
  await verifyPublicExperiment(data)
  return data
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [generation, evaluation, challenge, report, revision, output] = process.argv.slice(2)
  if (process.argv.length !== 8) throw new Error('Usage: node server/export/repair-demo.mjs <generation> <primary-evaluation> <challenge-evaluation> <revision-report> <revision-evaluation> <new-output-file>')
  const data = await exportPublicExperiment([generation, evaluation, challenge, report, revision])
  await writeFile(output, `${canonical(data)}\n`, {flag: 'wx'})
  console.log(`Verified ${data.suites.length} suites; public SHA-256 ${data.fingerprint}`)
}
