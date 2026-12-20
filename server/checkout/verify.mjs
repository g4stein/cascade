import {compare, integer} from '../../simulation/scheduler.mjs'
import {identifier, validateCheckoutScenario} from './scenario.mjs'

// The policy verifier requires policy-derived keys, timeout counts and fixed
// parent/task types. Do not forge that evidence. Verify the adapter's distinct
// trace against its one-order provider and receipt contract instead.
const results = ['PaymentCommitted', 'PaymentReused', 'PaymentRejected']
const callbacks = ['OrderArrived', 'ResponseReceived', 'TimerFired', 'LookupResult']
const parents = {
  OrderArrived: ['RunStarted'], RunEnded: ['RunStarted'],
  PaymentRequested: callbacks, TimerScheduled: callbacks, TimerCancelled: callbacks,
  LookupRequested: callbacks, CheckoutFailed: callbacks, TicketIssued: callbacks,
  TimerFired: ['TimerScheduled'], LookupResult: ['LookupRequested'],
  PaymentCommitted: ['PaymentRequested'], PaymentReused: ['PaymentRequested'],
  PaymentRejected: ['PaymentRequested'], ResponseDispatched: results,
  ResponseReceived: ['ResponseDispatched'], ResponseLost: ['ResponseDispatched']
}

export function verifyCheckout(input, execution) {
  const scenario = validateCheckoutScenario(input)
  const {order, provider, deadlineMs, limits} = scenario
  const findings = []
  const fail = (check, explanation, ...events) =>
    findings.push({check, explanation, eventIds: events.filter(Boolean).map(e => e.eventId)})
  const bad = (...events) => fail('ExecutionIntegrity', 'Invalid checkout trace or provider evidence', ...events)
  const events = execution?.events
  const seen = new Map(), children = new Map(), byKey = new Map(), charges = new Map(), receipts = []
  const receiptedCharges = new Set()
  const acknowledgments = [], failures = [], settled = new Map()
  const ledger = []
  const start = Array.isArray(events) ? events[0] : null
  const end = Array.isArray(events) ? events.at(-1) : null
  if (!Array.isArray(events) || start?.type !== 'RunStarted' || start.virtualMs !== 0 ||
      end?.type !== 'RunEnded' || end.payload?.complete !== (end.payload?.reason === null) ||
      (!end.payload.complete && !['resource-limit', 'adapter-error', 'unsupported-operation'].includes(end.payload.reason?.kind)) ||
      !integer(end.payload?.processed, 0, limits.maxTasks) || events.length > limits.maxTasks * 5 + 2) {
    bad()
    return {status: 'invalid', reason: {kind: 'execution-integrity'}, findings, ledger}
  }
  let attempts = 0, arrivals = 0
  for (const [i, event] of events.entries()) {
    const parent = seen.get(event?.parentEventId)
    const global = i === 0 || i === events.length - 1
    if (event?.schemaVersion !== 1 || event.runId !== start.runId || event.eventId !== `E${i}` ||
        event.sequence !== i || !event.payload ||
        !integer(event.virtualMs, 0, limits.maxVirtualMs) || !integer(event.priority, 0, 255) ||
        !integer(event.insertion, 0, limits.maxTasks - 1) ||
        (i && compare(events[i - 1], event) > 0) ||
        (i === 0 ? event.parentEventId !== null :
          !Object.hasOwn(parents, event.type) || !parents[event.type].includes(parent?.type)) ||
        (global ? event.orderId !== null : event.orderId !== order.id ||
          event.entityId !== order.buyerId || event.seatId !== order.seatId)) {
      bad(event)
      return {status: 'invalid', reason: {kind: 'execution-integrity'}, findings, ledger}
    }
    seen.set(event.eventId, event)
    if (parent) {
      const list = children.get(parent.eventId) ?? []
      list.push(event)
      children.set(parent.eventId, list)
    }
    const {type, payload, virtualMs, chargeId, attemptId} = event
    if (callbacks.includes(parent?.type) && (parent.virtualMs !== virtualMs || parent.insertion !== event.insertion))
      bad(parent, event)
    if (type === 'OrderArrived') {
      if (++arrivals !== 1 || virtualMs !== 0 || payload.amountMinor !== order.amountMinor || event.priority !== 0) bad(event)
    } else if (type === 'PaymentRequested') {
      if (attemptId !== ++attempts || !identifier(payload.key) || payload.amountMinor !== order.amountMinor) bad(event)
    } else if (results.includes(type)) {
      const {key} = parent.payload
      const earlier = byKey.get(key)
      const outcome = earlier ? 'reused' : provider.firstResponse === 'decline' ? 'declined' : 'committed'
      const expectedType = outcome === 'declined' ? 'PaymentRejected' : outcome === 'reused' ? 'PaymentReused' : 'PaymentCommitted'
      const expectedChargeId = earlier?.chargeId ?? (outcome === 'committed' ? `C${ledger.length + 1}` : null)
      if (type !== expectedType || payload.outcome !== outcome || chargeId !== expectedChargeId ||
          attemptId !== parent.attemptId || event.priority !== 2 ||
          virtualMs !== parent.virtualMs + provider.processMs || payload.amountMinor !== order.amountMinor) bad(parent, event)
      if (type === 'PaymentCommitted') {
        byKey.set(key, event)
        charges.set(chargeId, event)
        ledger.push({chargeId, orderId: order.id, amountMinor: order.amountMinor, key, virtualMs, eventId: event.eventId})
      }
    } else if (type === 'ResponseDispatched' || type === 'ResponseLost' || type === 'ResponseReceived') {
      if (attemptId !== parent.attemptId || chargeId !== parent.chargeId) bad(parent, event)
      if (type === 'ResponseDispatched' || type === 'ResponseReceived') {
        if (payload.outcome !== parent.payload.outcome) bad(parent, event)
      }
      if (type === 'ResponseReceived') {
        const payment = seen.get(seen.get(parent.parentEventId).parentEventId)
        if (event.priority !== 3 || virtualMs !== payment.virtualMs +
            (attemptId === 1 ? provider.firstAckMs : provider.retryAckMs) ||
            (attemptId === 1 && provider.firstResponse === 'drop')) bad(parent, event)
        acknowledgments.push(event)
      } else if (event.priority !== 2 || virtualMs !== parent.virtualMs || event.insertion !== parent.insertion ||
          (type === 'ResponseLost' && !(attemptId === 1 && provider.firstResponse === 'drop'))) bad(parent, event)
    } else if (type === 'TimerScheduled') {
      if (!integer(payload.delayMs, 1, 50_000)) bad(event)
    } else if (type === 'TimerCancelled' || type === 'TimerFired') {
      const timer = type === 'TimerFired' ? parent : seen.get(payload.timerEventId)
      if (timer?.type !== 'TimerScheduled' || settled.has(timer.eventId) ||
          (type === 'TimerFired' && (event.priority !== 4 || virtualMs !== timer.virtualMs + timer.payload.delayMs)))
        bad(timer, event)
      if (timer) settled.set(timer.eventId, event)
    } else if (type === 'LookupRequested' || type === 'LookupResult') {
      if (provider.lookupMs === null) bad(event)
      if (type === 'LookupResult') {
        const first = ledger[0]
        if (event.priority !== 5 || virtualMs !== parent.virtualMs + provider.lookupMs ||
            chargeId !== (first?.chargeId ?? null) || payload.outcome !== (first ? 'found' : 'not-found')) bad(parent, event)
      }
    } else if (type === 'CheckoutFailed') {
      if (!['declined', 'payment-unconfirmed'].includes(payload.reason)) bad(event)
      failures.push(event)
    } else if (type === 'TicketIssued') {
      receipts.push(event)
      const charge = charges.get(chargeId), observation = seen.get(payload.observationEventId)
      if (!charge || !observation || !['ResponseReceived', 'LookupResult'].includes(observation.type) ||
          observation.chargeId !== chargeId || observation.sequence <= charge.sequence)
        fail('UnconfirmedReceipt', 'Receipt lacks a committed charge and prior checkout-visible confirmation', event, charge, observation)
      else receiptedCharges.add(chargeId)
    }
  }
  if (end.payload.complete) {
    if (arrivals !== 1 || !end.payload.processed) bad(end)
    for (const event of events) {
      const next = children.get(event.eventId) ?? []
      if (event.type === 'PaymentRequested' && next.filter(child => results.includes(child.type)).length !== 1 ||
          results.includes(event.type) && next.filter(child => child.type === 'ResponseDispatched').length !== 1 ||
          event.type === 'ResponseDispatched' && next.filter(child => ['ResponseReceived', 'ResponseLost'].includes(child.type)).length !== 1 ||
          event.type === 'LookupRequested' && next.filter(child => child.type === 'LookupResult').length !== 1 ||
          event.type === 'TimerScheduled' && !settled.has(event.eventId)) bad(event)
    }
  } else fail('ExecutionComplete', 'Execution did not drain the queue; business findings are provisional', end)
  if (ledger.length > 1) fail('DuplicateCharges', 'Order has more than one committed charge', ...charges.values())
  if (receipts.length > 1) fail('DuplicateTicket', 'Order has more than one receipt', ...receipts)
  if (failures.length > 1 || failures.length && receipts.length)
    fail('ConflictingOutcomes', 'Checkout emitted multiple terminal outcomes', ...failures, ...receipts)
  if (end.payload.complete) {
    for (const [id, charge] of charges) {
      if (!receiptedCharges.has(id)) fail('MissingReceipt', 'Committed charge has no matching confirmed receipt', charge)
    }
    const legitimateDecline = failures.length === 1 && failures[0].payload.reason === 'declined' &&
      acknowledgments.some(e => e.payload.outcome === 'declined' && e.sequence < failures[0].sequence) && !ledger.length
    if (failures.some(e => e.payload.reason === 'declined') && !legitimateDecline)
      fail('UnconfirmedDecline', 'Decline lacks a prior declined response or a charge was committed', ...failures)
    if (!receipts.length && !legitimateDecline) fail('UnresolvedOrder', 'No receipt or confirmed decline', ...failures)
    for (const terminal of [...receipts, ...failures]) {
      if (terminal.virtualMs > deadlineMs) fail('Deadline', 'Checkout outcome exceeded the order deadline', terminal)
    }
  }
  const invalid = findings.some(f => f.check === 'ExecutionIntegrity') || !end.payload.complete
  return {status: invalid ? 'invalid' : findings.length ? 'fail' : 'pass',
    reason: invalid ? end.payload.reason ?? {kind: 'execution-integrity'} : null,
    findings, ledger, processedTasks: end.payload.processed, receiptMs: receipts[0]?.virtualMs ?? null}
}
