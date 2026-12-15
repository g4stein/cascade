import {freeze} from '../scenarios/schema.mjs'
import {canonical, digest} from '../simulation/trace.mjs'
import {runCandidate} from './runner.mjs'
import {readRepairJson, reject, utf8Size} from './repair-json.mjs'

export const DIAGNOSTIC_BYTES = 16_384
const EVENT_LIMIT = 32, FINDING_LIMIT = 8, FAULT_LIMIT = 8
const sources = new WeakSet()

export const repairContract = freeze({
  policySchemaVersion: 1,
  fields: {keyMode: ['attempt', 'order'], timeoutMultiplier: {integer: true, min: 1, max: 4},
    recovery: ['retry', 'lookup']},
  constraints: ['lookup requires keyMode order']
})

export function measured(run) {
  const m = run.verdict.metrics
  return {status: run.verdict.status, committedCharges: m.committedCharges, duplicateCharges: m.duplicateCharges,
    successfulOrders: m.successfulOrders, completionDenominator: m.completionDenominator,
    confirmedTickets: m.confirmedTickets, providerCalls: m.providerCalls, virtualP50Ms: m.virtualP50Ms,
    virtualP95Ms: m.virtualP95Ms, virtualP99Ms: m.virtualP99Ms, virtualRecoveryP95Ms: m.virtualRecoveryP95Ms}
}

// Only trusted callers choose the primary scenario and source policy. Never
// construct this context from an imported trace, verdict or diagnostic packet.
export async function prepareRepairSource(scenario, policy) {
  const run = await runCandidate(scenario, policy)
  if (run.verdict.status !== 'fail')
    reject('source_status', '$', 'Diagnostic source must be a failed (not passing or incomplete) execution')
  const {execution: {scenario: s, policy: p, events, engineVersion}, verdict} = run
  const findings = verdict.violations.slice(0, FINDING_LIMIT)
  const targets = new Set(findings.map(f => f.orderId).filter(Boolean))
  const byId = new Map(events.map(e => [e.eventId, e]))
  const selected = new Set()
  const add = id => {
    if (selected.size < EVENT_LIMIT && byId.has(id)) selected.add(id)
  }
  // Take one cited event per finding before filling from any one finding.
  for (const f of findings) add(f.eventIds[0])
  for (const f of findings) for (const id of f.eventIds) add(id)
  for (const id of [...selected]) {
    let parent = byId.get(id).parentEventId
    while (parent && !selected.has(parent) && selected.size < EVENT_LIMIT) {
      add(parent)
      parent = byId.get(parent).parentEventId
    }
  }
  add(events[0].eventId)
  add(events.at(-1).eventId)
  for (const e of events) if (targets.has(e.orderId)) add(e.eventId)
  const causalEvents = events.filter(e => selected.has(e.eventId)).map(e => ({
    eventId: e.eventId, type: e.type, virtualMs: e.virtualMs, orderId: e.orderId,
    attemptId: e.attemptId, chargeId: e.chargeId, parentEventId: e.parentEventId
  }))
  const faults = s.faults.filter(f => !f.orderId || targets.has(f.orderId)).slice(0, FAULT_LIMIT)
  const diagnostic = freeze({
    schemaVersion: 1, engineVersion,
    scenario: {schemaVersion: s.schemaVersion, id: s.id, timeUnit: s.timeUnit,
      buyerCount: s.buyerCount, seatCount: s.seatCount, provider: s.provider, client: s.client,
      requirements: s.requirements, limits: s.limits, faults},
    existingPolicy: p,
    failure: {categories: [...new Set(verdict.failedChecks.map(f => f.category))],
      violatedInvariants: verdict.failedChecks,
      findings: findings.map(f => ({check: f.check, orderId: f.orderId,
        eventIds: f.eventIds.filter(id => selected.has(id)), citedEvents: f.eventIds.length}))},
    observed: measured(run), repairContract, sourceExecutionFingerprint: run.digest,
    causalEvents, omitted: {events: events.length - causalEvents.length,
      findings: verdict.violations.length - findings.length, faults: s.faults.length - faults.length}
  })
  if (utf8Size(canonical(diagnostic)) > DIAGNOSTIC_BYTES)
    reject('size', '$', 'Diagnostic projection exceeds the packet budget')
  const source = freeze({diagnostic, diagnosticFingerprint: await digest(diagnostic), scenario: s, policy: p})
  sources.add(source)
  return source
}

export function requireRepairSource(source) {
  if (!sources.has(source)) reject('source', '$', 'A locally prepared failed execution is required')
}

export function checkDiagnostic(text, source) {
  requireRepairSource(source)
  if (canonical(readRepairJson(text, DIAGNOSTIC_BYTES)) !== canonical(source.diagnostic))
    reject('source_mismatch', '$', 'Diagnostic does not match the recomputed source execution')
}
