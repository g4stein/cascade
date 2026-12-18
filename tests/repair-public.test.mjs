import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {digest} from '../simulation/trace.mjs'
import {publicScenario, publicNarrative, exportPublicExperiment} from '../server/export/repair-demo.mjs'
import {verifyPublicExperiment, verifyPublicHeader, inspectPublicCase, replayPublicSuite} from '../lab/repair-public.mjs'

const asset = new URL('../src/data/repair-demo.json', import.meta.url)
const raw = await readFile(asset, 'utf8')
const data = JSON.parse(raw)
const unseen = data.suites.find(s => s.id === 'unseen')
const repack = async body => {
  delete body.fingerprint
  body.fingerprint = await digest(body)
  return body
}

test('public data uses explicit allowlists and contains no private evidence fields', async () => {
  const extra = {apiKey: 'SECRET', privatePath: 'C:\\secret', rawPayload: {billing: 'private'}}
  const s = unseen.cases.find(c => c.scenario.faults.length).scenario
  assert.deepEqual(publicScenario({...s, ...extra, orders: s.orders.map(o => ({...o, ...extra})),
    provider: {...s.provider, ...extra}, faults: s.faults.map(f => ({...f, ...extra}))}), s)
  const {diagnosis, assumptions, modelLabel, eventIds} = data.recorded.first
  assert.deepEqual(publicNarrative({...extra, request: {providerReportedModel: modelLabel, ...extra},
    accepted: {policy: {keyMode: 'order', recovery: 'lookup', timeoutMultiplier: 2, ...extra},
      proposal: {diagnosis, assumptions, supportingEventIds: eventIds, ...extra}}}), data.recorded.first)
  assert.deepEqual(Object.keys(data).sort(), ['engineVersion', 'fingerprint', 'opening', 'policies', 'recorded', 'references', 'schemaVersion', 'suites'])
  assert.doesNotMatch(raw, /headers|billing|token[s]?"|account[s]?"|apiKey|rawPayload|providerResponse|revisionInput|out[\\/]|[A-Z]:\\\\|fireworks\.ai|Bearer\s/i)
  await assert.rejects(exportPublicExperiment(Array(5).fill(asset)), /Unreviewed evidence/)
})

test('recorded event evidence reproduces the exact one-millisecond boundary', async () => {
  const {incident, first, counterexample: {before, after}} = await verifyPublicHeader(data)
  assert.equal(incident.row.duplicateCharges, 1)
  assert.deepEqual(incident.findings[0].eventIds, ['E4', 'E10'])
  assert.equal(first.row.status, 'pass')
  for (const [run, timeout, ticket, deadlineFailures] of [[before, 2000, 2501, 1], [after, 1000, 1501, 0]]) {
    assert.equal(run.events.find(e => e.type === 'Timeout').virtualMs, timeout)
    assert.equal(run.events.find(e => e.type === 'TicketIssued').virtualMs, ticket)
    assert.equal(run.events.find(e => e.type === 'LookupResult').virtualMs - timeout, 501)
    assert.equal(run.row.deadlineFailures, deadlineFailures)
  }
})

test('public verification rejects changed input, trace and result projections', async () => {
  const altered = structuredClone(data)
  altered.opening.counterexample.before.events.at(-1).virtualMs++
  await assert.rejects(verifyPublicHeader(altered), /public package/)
  await assert.rejects(verifyPublicHeader(await repack(altered)), /counterexample traces/)
  const s = structuredClone(unseen)
  s.cases[0].scenario.provider.lookupMs++
  await assert.rejects(replayPublicSuite(data, s), /unseen inputs/)
  const tiny = {...data.suites[0], resultFingerprint: '0'.repeat(64)}
  await assert.rejects(replayPublicSuite(data, tiny), /original-primary results/)
})

test('all eight public suites replay offline; paired rows and forensic case stay bound', async () => {
  const progress = []
  const suites = await verifyPublicExperiment(data, message => progress.push(message))
  assert.equal(progress.length, 9)
  assert.equal(suites.length, 8)
  const trial = suites.at(-1), {paired, candidates, cases} = trial
  assert.equal(trial.id, 'unseen')
  assert.deepEqual(suites.filter(s => s.classification === 'historical').map(s => s.cases.length), [8, 40, 40])
  assert.equal(suites.find(s => s.id === 'fresh').classification, 'exposed')
  const metrics = c => [c.metrics.attempted, c.metrics.passed, c.metrics.deadlineFailures, c.metrics.operations, c.metrics.virtualP95Ms, c.qualified]
  assert.deepEqual(metrics(paired.original), [100, 56, 44, 170, 4000, false])
  assert.deepEqual(metrics(paired.revised), [100, 92, 8, 190, 2820, false])
  assert.deepEqual(Object.values(paired.transitions).map(list => list.length), [36, 0, 56, 8, 0])
  assert.equal(paired.everyBehaviorFails.length, 3)
  assert.equal(new Set(candidates.map(c => c.behavior)).size, 12)
  assert.deepEqual(paired.revised, paired.references.reconcile)
  assert.equal(candidates.filter(c => c.behavior === data.references.reconcile).length, 1)
  assert.equal(new Set(cases.map(c => c.caseId)).size, 100)
  const failedId = paired.everyBehaviorFails[0]
  const row = cases.find(c => c.caseId === failedId)
  const inspected = await inspectPublicCase(data, failedId, row)
  assert.deepEqual(inspected.scenario, unseen.cases.find(c => c.caseId === failedId).scenario)
  assert.ok(inspected.after.findings.length)
  assert.ok(inspected.after.findings.every(f => f.eventIds.every(id => inspected.after.events.some(e => e.eventId === id))))
  await assert.rejects(inspectPublicCase(data, failedId, cases.find(c => c !== row)), /case selection/)
  await assert.rejects(inspectPublicCase(data, failedId, {...row, after: {...row.after, digest: 'tampered'}}), /paired evidence/)
})
