import {eventLabel, fmtMs, fmtNumber} from '../ui/format.mjs'

const signed = value => `${value > 0 ? '+' : ''}${fmtNumber(value)}`

function laneSummary(name, run, arrival, budget) {
  const events = run.events ?? []
  const timeout = events.find(event => event.type === 'Timeout') ?? null
  const lookup = events.find(event => event.type === 'LookupRequested') ?? null
  const lookupResult = events.find(event => event.type === 'LookupResult') ?? null
  const ticket = events.find(event => event.type === 'TicketIssued') ?? null
  const lookupStart = lookup?.virtualMs ?? timeout?.virtualMs ?? null
  const waitMs = lookupStart === null ? null : lookupStart - arrival
  const lookupMs = ticket && lookupStart !== null ? ticket.virtualMs - lookupStart : null
  const elapsedMs = ticket ? ticket.virtualMs - arrival : null
  const marginMs = elapsedMs === null ? null : budget - elapsedMs
  const lateMs = marginMs !== null && marginMs < 0 ? -marginMs : 0
  const remainingMs = marginMs !== null && marginMs >= 0 ? marginMs : 0
  const status = ticket ? (marginMs < 0 ? 'violated' : 'satisfied') : 'pending'
  return {name, run, events, timeout, lookup, lookupResult, ticket, lookupStart,
    waitMs, lookupMs, elapsedMs, marginMs, lateMs, remainingMs, status,
    findings: run.findings ?? [], row: run.row ?? null}
}

export function summarizeCounterexample(counterexample, scenario) {
  const arrival = scenario.orders?.[0]?.atMs ?? 0
  const budget = scenario.requirements.deadlineMs
  const deadlineAt = arrival + budget
  return {caseId: counterexample.caseId, arrival, budget, deadlineAt,
    original: laneSummary('Original repair', counterexample.before, arrival, budget),
    revised: laneSummary('Revised repair', counterexample.after, arrival, budget)}
}

export function laneOutcome(lane) {
  if (lane.status === 'pending') return 'Ticket not yet visible'
  if (lane.status === 'violated') {
    return `${fmtMs(lane.elapsedMs)}, ${fmtMs(lane.lateMs)} late, Deadline violated`
  }
  return `${fmtMs(lane.elapsedMs)}, ${fmtMs(lane.remainingMs)} remaining, Deadline satisfied`
}

export function completedBoundaryText(summary) {
  return `Original repair: ${laneOutcome(summary.original)}. Revised repair: ${laneOutcome(summary.revised)}.`
}

export function buildDwellPlan(summary) {
  const points = new Map()
  const add = (ms, holdMs, kind) => {
    if (!Number.isFinite(ms) || ms <= 0) return
    const previous = points.get(ms)
    if (!previous || holdMs > previous.holdMs) points.set(ms, {ms, holdMs, kind})
  }
  for (const lane of [summary.original, summary.revised]) {
    if (lane.timeout) add(lane.timeout.virtualMs - summary.arrival, 240, 'timeout')
    if (lane.ticket) add(lane.elapsedMs, lane.status === 'violated' ? 950 : 650, 'ticket')
  }
  add(summary.budget, 900, 'deadline')
  return [...points.values()].sort((a, b) => a.ms - b.ms)
}

export function magnifierModel(summary, {originalTicketVisible = false, overviewScale = 3000} = {}) {
  const span = 4
  const start = summary.deadlineAt - 2
  const end = summary.deadlineAt + 2
  const percent = value => Math.max(0, Math.min(100, ((value - start) / span) * 100))
  const ticks = Array.from({length: span + 1}, (_, index) => start + index)
  const ticket = originalTicketVisible ? summary.original.ticket : null
  const inside = ticket && ticket.virtualMs >= start && ticket.virtualMs <= end ? ticket : null
  const deadlinePct = percent(summary.deadlineAt)
  const ticketPct = inside ? percent(inside.virtualMs) : null
  return {
    start, end, span, ticks, deadlineAt: summary.deadlineAt, deadlinePct,
    ticket, ticketPct, insideWindow: Boolean(inside),
    lateDelta: inside ? inside.virtualMs - summary.deadlineAt : null,
    label: `Scale: ${fmtMs(span)} across this strip; overview: ${fmtMs(overviewScale)} across`,
    caption: inside
      ? `Deadline ${fmtMs(summary.deadlineAt)} → original ticket ${fmtMs(inside.virtualMs)}: ${fmtMs(inside.virtualMs - summary.deadlineAt)} ${inside.virtualMs > summary.deadlineAt ? 'late' : 'inside the deadline'}.`
      : `Deadline instant: ${fmtMs(summary.deadlineAt)}. No original ticket is visible yet.`
  }
}

export function trialFindings(paired) {
  const before = paired.original.metrics
  const after = paired.revised.metrics
  return {
    fixed: paired.transitions.fixed.length,
    newlyBroken: paired.transitions.newlyBroken.length,
    remainingFailures: paired.transitions.unchangedFailing.length,
    unchangedPassing: paired.transitions.unchangedPassing.length,
    withSkip: paired.transitions.withSkip.length,
    everyBehaviorFails: paired.everyBehaviorFails.length,
    beforePassed: before.passed, afterPassed: after.passed, attempted: after.attempted,
    beforeDeadlineFailures: before.deadlineFailures, afterDeadlineFailures: after.deadlineFailures,
    beforeOperations: before.operations, afterOperations: after.operations,
    operationDelta: after.operations - before.operations,
    beforeP95: before.virtualP95Ms, afterP95: after.virtualP95Ms,
    p95Reduction: before.virtualP95Ms - after.virtualP95Ms,
    originalQualified: paired.original.qualified, revisedQualified: paired.revised.qualified
  }
}

export function qualificationMessage(findings) {
  if (!findings.originalQualified && !findings.revisedQualified) {
    return 'Strict qualification not met · neither repair passes every unseen case.'
  }
  if (findings.originalQualified && findings.revisedQualified) return 'Both repairs strictly qualify.'
  return `${findings.originalQualified ? 'Original' : 'Revised'} repair strictly qualifies; the other does not.`
}

export function tradeoffMessage(findings) {
  if (findings.operationDelta === 0) {
    return `Provider operations unchanged at ${fmtNumber(findings.afterOperations)}.`
  }
  const amount = fmtNumber(Math.abs(findings.operationDelta))
  const direction = findings.operationDelta > 0 ? 'additional' : 'fewer'
  return `${amount} ${direction} provider operations for ${fmtNumber(findings.fixed)} fixed cases; ${fmtNumber(findings.afterDeadlineFailures)} deadline failures remain.`
}

export function selectShortcutCases(paired, cases) {
  const ids = new Set(cases.map(item => item.caseId))
  const first = list => list.find(caseId => ids.has(caseId)) ?? null
  return {
    repaired: first(paired.transitions.fixed),
    remainingFailure: first(paired.transitions.unchangedFailing),
    everyFailure: first(paired.everyBehaviorFails)
  }
}

export function summarizeCaseRun(run, scenario) {
  const arrival = scenario.orders?.[0]?.atMs ?? 0
  const budget = scenario.requirements.deadlineMs
  const deadlineAt = arrival + budget
  const ticket = run.events.find(event => event.type === 'TicketIssued') ?? null
  const elapsedMs = ticket ? ticket.virtualMs - arrival : null
  const marginMs = elapsedMs === null ? null : budget - elapsedMs
  const lateMs = marginMs !== null && marginMs < 0 ? -marginMs : 0
  const remainingMs = marginMs !== null && marginMs >= 0 ? marginMs : 0
  const findings = run.findings ?? []
  const deadlineFinding = findings.find(finding => finding.check === 'Deadline') ?? null
  const status = run.row?.status ?? 'skipped'
  let verdict = status === 'pass' ? 'Pass' : 'Fail'
  let tone = status === 'pass' ? 'pass' : status === 'fail' ? 'fail' : 'muted'
  if (status === 'skipped') verdict = 'Skipped'
  else if (deadlineFinding || (ticket && marginMs < 0)) { verdict = 'Deadline violated'; tone = 'fail' }
  else if (ticket && status === 'pass') verdict = 'Deadline satisfied'
  else if (findings.length) verdict = `${findings[0].check} failed`
  const marginLabel = 'Measured deadline margin'
  let marginValue = 'No ticket issued'
  if (marginMs !== null && marginMs < 0) marginValue = `${fmtMs(lateMs)} late`
  else if (marginMs !== null) marginValue = `${fmtMs(remainingMs)} remaining`
  return {run, scenario, arrival, budget, deadlineAt, ticket, elapsedMs, marginMs, lateMs, remainingMs,
    findings, deadlineFinding, status, verdict, tone, marginLabel, marginValue,
    operations: run.row?.operations ?? null, latencies: run.row?.latencies ?? []}
}

export function deadlineExplanation(summary) {
  if (!summary.ticket || summary.elapsedMs === null) return 'No ticket was issued in this run.'
  const base = `${fmtMs(summary.ticket.virtualMs)} − ${fmtMs(summary.arrival)} = ${fmtMs(summary.elapsedMs)} elapsed latency. ` +
    `The ${fmtMs(summary.budget)} deadline budget expires at ${fmtMs(summary.deadlineAt)} absolute: `
  if (summary.marginMs < 0) {
    return `${base}${fmtMs(summary.elapsedMs)} − ${fmtMs(summary.budget)} = ${fmtMs(summary.lateMs)} past the deadline.`
  }
  return `${base}${fmtMs(summary.remainingMs)} remains before the deadline.`
}

function declaredFault(fault) {
  if (fault.type === 'drop') return `Acknowledgment drop on attempt ${fault.attempt} (injected input).`
  if (fault.type === 'restart') return `Worker restart at ${fmtMs(fault.atMs)} (injected input).`
  if (fault.type === 'delay') return `Acknowledgment delayed ${fmtMs(fault.delayMs)} on attempt ${fault.attempt} (injected input).`
  if (fault.type === 'duplicate') return `Duplicate acknowledgment after ${fmtMs(fault.delayMs)} on attempt ${fault.attempt} (injected input).`
  if (fault.type === 'unavailable') return `Provider unavailable ${fmtMs(fault.atMs)}–${fmtMs(fault.endMs)} (injected input).`
  return 'Payment decline (injected input).'
}

export function traceFaultNarrative(scenario, run) {
  const events = run.events ?? []
  const byId = new Map(events.map(event => [event.eventId, event]))
  const declared = (scenario.faults ?? []).map(fault => ({kind: 'input', text: declaredFault(fault)}))
  const observed = []
  for (const event of events) {
    if (!['ResponseLost', 'WorkerRestarted', 'LookupLost', 'Timeout', 'RetryExhausted'].includes(event.type)) continue
    const child = events.find(candidate => candidate.parentEventId === event.eventId)
    const parent = event.parentEventId ? byId.get(event.parentEventId) : null
    let text = ''
    if (event.type === 'ResponseLost') {
      text = `Provider response lost at ${fmtMs(event.virtualMs)} (${event.eventId})` +
        `${event.chargeId ? ` for charge ${event.chargeId}` : ''}` +
        `${parent ? `, after ${eventLabel(parent.type)} (${parent.eventId})` : ''}.`
    } else if (event.type === 'WorkerRestarted') {
      text = `Worker restarted at ${fmtMs(event.virtualMs)} (${event.eventId}).`
    } else if (event.type === 'LookupLost') {
      text = `Ledger lookup lost at ${fmtMs(event.virtualMs)} (${event.eventId})` +
        `${parent ? `, after ${eventLabel(parent.type)} (${parent.eventId})` : ''}.`
    } else if (event.type === 'Timeout') {
      text = `Client timeout fired at ${fmtMs(event.virtualMs)} (${event.eventId}).`
    } else {
      text = `${eventLabel(event.type)} at ${fmtMs(event.virtualMs)} (${event.eventId}).`
    }
    if (child) text += ` Followed by ${eventLabel(child.type)} (${child.eventId}) at ${fmtMs(child.virtualMs)}.`
    observed.push({kind: 'trace', eventId: event.eventId, text})
  }
  return {declared, observed}
}
