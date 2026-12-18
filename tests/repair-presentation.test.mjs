import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {
  buildDwellPlan,
  completedBoundaryText,
  deadlineExplanation,
  magnifierModel,
  qualificationMessage,
  selectShortcutCases,
  summarizeCaseRun,
  summarizeCounterexample,
  traceFaultNarrative,
  tradeoffMessage,
  trialFindings
} from '../src/views/repair-evidence.mjs'
import {publicRun, replayPublicSuite} from '../lab/repair-public.mjs'
import {behaviorKey, enumeratePolicySpace} from '../lab/policy-space.mjs'

const raw = await readFile(new URL('../src/data/repair-demo.json', import.meta.url), 'utf8')
const data = JSON.parse(raw)
const counterScenario = data.suites.find(suite => suite.id === 'selected-counterexample').cases[0].scenario
const unseen = data.suites.find(suite => suite.id === 'unseen')
const legal = enumeratePolicySpace()
const policyFor = behavior => legal.find(policy => behaviorKey(policy) === behavior)

test('counterexample presentation derives the exact one-millisecond boundary', () => {
  const summary = summarizeCounterexample(data.opening.counterexample, counterScenario)
  assert.deepEqual([summary.arrival, summary.budget, summary.deadlineAt], [0, 2500, 2500])
  assert.deepEqual([summary.original.waitMs, summary.original.lookupMs, summary.original.elapsedMs],
    [2000, 501, 2501])
  assert.deepEqual([summary.original.lateMs, summary.original.remainingMs, summary.original.status],
    [1, 0, 'violated'])
  assert.deepEqual([summary.revised.waitMs, summary.revised.lookupMs, summary.revised.elapsedMs],
    [1000, 501, 1501])
  assert.deepEqual([summary.revised.lateMs, summary.revised.remainingMs, summary.revised.status],
    [0, 999, 'satisfied'])
  assert.equal(completedBoundaryText(summary),
    'Original repair: 2,501 ms, 1 ms late, Deadline violated. Revised repair: 1,501 ms, 999 ms remaining, Deadline satisfied.')
})

test('magnified deadline inspection is honestly scaled and reveals the ticket only when visible', () => {
  const summary = summarizeCounterexample(data.opening.counterexample, counterScenario)
  const hidden = magnifierModel(summary, {originalTicketVisible: false, overviewScale: 3000})
  assert.deepEqual([hidden.start, hidden.end, hidden.span], [2498, 2502, 4])
  assert.deepEqual(hidden.ticks, [2498, 2499, 2500, 2501, 2502])
  assert.equal(hidden.ticketPct, null)
  assert.match(hidden.caption, /No original ticket is visible yet/)
  assert.match(hidden.label, /4 ms across this strip; overview: 3,000 ms across/)
  const revealed = magnifierModel(summary, {originalTicketVisible: true, overviewScale: 3000})
  assert.equal(revealed.ticketPct, 75)
  assert.equal(revealed.lateDelta, 1)
  assert.match(revealed.caption, /Deadline 2,500 ms → original ticket 2,501 ms: 1 ms late/)
})

test('guided playback dwell plan emphasizes the boundary without changing timestamps', () => {
  const summary = summarizeCounterexample(data.opening.counterexample, counterScenario)
  const plan = buildDwellPlan(summary)
  assert.deepEqual(plan.map(point => point.ms), [1000, 1501, 2000, 2500, 2501])
  assert.deepEqual(plan.find(point => point.kind === 'deadline'), {ms: 2500, holdMs: 900, kind: 'deadline'})
  assert.equal(plan.at(-1).holdMs, 950)
})

test('unseen trial findings, qualification and shortcuts come from paired evidence', async () => {
  const suite = await replayPublicSuite(data, unseen)
  const findings = trialFindings(suite.paired)
  assert.deepEqual([
    findings.fixed, findings.newlyBroken, findings.remainingFailures, findings.operationDelta,
    findings.beforeP95, findings.afterP95, findings.everyBehaviorFails
  ], [36, 0, 8, 20, 4000, 2820, 3])
  assert.match(qualificationMessage(findings), /Strict qualification not met/)
  assert.match(tradeoffMessage(findings), /20 additional provider operations for 36 fixed cases; 8 deadline failures remain/)
  assert.deepEqual(selectShortcutCases(suite.paired, suite.cases), {
    repaired: 'unseen/1', remainingFailure: 'unseen/14', everyFailure: 'unseen/20'
  })
})

test('case evidence distinguishes absolute time, arrival-relative latency and the 320 ms miss', async () => {
  const input = unseen.cases.find(item => item.caseId === 'unseen/20')
  const before = await publicRun(input.scenario, policyFor(data.recorded.first.behavior))
  const after = await publicRun(input.scenario, policyFor(data.recorded.revision.behavior))
  const summary = summarizeCaseRun(after, input.scenario)
  assert.deepEqual([summary.arrival, summary.ticket.virtualMs, summary.elapsedMs, summary.deadlineAt],
    [108, 2928, 2820, 2608])
  assert.deepEqual([summary.budget, summary.lateMs, summary.marginMs, summary.operations],
    [2500, 320, -320, 3])
  assert.equal(summary.verdict, 'Deadline violated')
  assert.equal(summary.marginValue, '320 ms late')
  assert.match(deadlineExplanation(summary), /2,928 ms − 108 ms = 2,820 ms elapsed latency/)
  assert.match(deadlineExplanation(summary), /expires at 2,608 ms absolute/)
  assert.match(deadlineExplanation(summary), /2,820 ms − 2,500 ms = 320 ms past the deadline/)
  assert.ok(after.findings.some(finding => finding.check === 'Deadline' && finding.eventIds.includes('E14')))
  const original = summarizeCaseRun(before, input.scenario)
  assert.deepEqual([original.arrival, original.ticket.virtualMs, original.elapsedMs, original.operations],
    [108, 3928, 3820, 2])
})

test('fault narrative reports only declared inputs and observed trace events', async () => {
  const input = unseen.cases.find(item => item.caseId === 'unseen/20')
  const after = await publicRun(input.scenario, policyFor(data.recorded.revision.behavior))
  const narrative = traceFaultNarrative(input.scenario, after)
  assert.match(narrative.declared.map(item => item.text).join(' '), /Worker restart at 1,284 ms/)
  const observed = narrative.observed.map(item => item.text).join(' ')
  assert.match(observed, /Worker restarted at 1,284 ms \(E8\)/)
  assert.match(observed, /Ledger lookup lost at 1,752 ms \(E9\), after Ledger lookup requested \(E7\)/)
  assert.match(observed, /Provider response lost at 2,738 ms \(E12\) for charge C1/)
  assert.ok(narrative.observed.every(item => item.kind === 'trace' && item.eventId))
})
