import {validateScenario, freeze, exact} from '../scenarios/schema.mjs'
import {validateTrace} from './validate.mjs'
import {compare, integer} from '../simulation/scheduler.mjs'

const checks = {
  EventSchema: 'protocol', EventOrdering: 'protocol', Causality: 'protocol', UniqueEventId: 'protocol',
  Protocol: 'protocol', ExecutionIntegrity: 'protocol', RetryBudget: 'protocol', Associations: 'safety', DuplicateCharges: 'safety',
  MissingCharge: 'safety', PaymentAmount: 'safety', DuplicateTicket: 'safety', SeatConflict: 'safety',
  RejectedReservationCharged: 'safety', PermanentDecline: 'safety', MissingAcknowledgment: 'completion',
  UnresolvedOrder: 'completion', Deadline: 'latency', ExecutionComplete: 'completion'
}
const positive = event => ['committed', 'reused'].includes(event?.payload.outcome)
const percentile = (sorted, p) => sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null
const taskTypes = new Set(['arrival', 'restart', 'process', 'reply', 'timeout', 'lookup'])

function validateTaskLedger(execution, scenario, events, byId, end, fail) {
  const ledger = execution.taskLedger
  if (!Array.isArray(ledger)) {
    fail('ExecutionIntegrity', 'Scheduler task evidence is missing')
    return
  }
  if (ledger.length > scenario.limits.maxEvents) {
    fail('ExecutionIntegrity', 'Scheduler task evidence exceeds the execution limit', [end])
    return
  }
  if (end?.type === 'RunEnded' && end.payload.processed !== ledger.length)
    fail('ExecutionIntegrity', 'Recorded processed count does not match scheduler evidence', [end])
  const covered = new Set()
  let previous = null
  for (let i = 0; i < ledger.length; i++) {
    const task = ledger[i]
    if (!exact(task, ['sequence', 'virtualMs', 'priority', 'insertion', 'type', 'eventIds']) ||
        task.sequence !== i + 1 || !integer(task.virtualMs, 0, scenario.limits.maxVirtualMs) ||
        !integer(task.priority, 0, 255) || !integer(task.insertion, 0, Number.MAX_SAFE_INTEGER) ||
        !taskTypes.has(task.type) || !Array.isArray(task.eventIds)) {
      fail('ExecutionIntegrity', `Invalid scheduler task at index ${i}`, [end])
      return
    }
    if (previous && compare(previous, task) > 0) {
      fail('ExecutionIntegrity', 'Scheduler tasks are not in canonical order', [end])
      return
    }
    previous = task
    let priorSequence = -1
    for (const eventId of task.eventIds) {
      const event = byId.get(eventId)
      if (!event || covered.has(eventId) || event.type === 'RunStarted' || event.type === 'RunEnded' ||
          event.virtualMs !== task.virtualMs || event.priority !== task.priority ||
          event.insertion !== task.insertion || event.sequence <= priorSequence) {
        fail('ExecutionIntegrity', 'Scheduler task does not match its recorded events', [event, end])
        return
      }
      priorSequence = event.sequence
      covered.add(eventId)
    }
  }
  if (events.some(event => !['RunStarted', 'RunEnded'].includes(event.type) && !covered.has(event.eventId)))
    fail('ExecutionIntegrity', 'An execution event is missing from scheduler evidence', [end])
}

export function verify(contract, evidence) {
  const violations = []
  const fail = (check, explanation, events = [], orderId = null) => violations.push({
    check, category: checks[check], explanation,
    orderId: orderId ?? events.find(e => e?.orderId)?.orderId ?? null,
    eventIds: [...new Set(events.filter(Boolean).map(e => e.eventId))]
  })
  function verdict(metrics, incomplete = false, unknown = []) {
    const failed = new Set(violations.map(v => v.check))
    const pending = new Set(unknown.filter(k => !failed.has(k)))
    const format = k => ({check: k, category: checks[k]})
    const status = incomplete ? 'incomplete' : failed.size ? 'fail' : 'pass'
    return freeze({status, passedChecks: Object.keys(checks).filter(k => !failed.has(k) && !pending.has(k)).map(format),
      failedChecks: [...failed].map(format), inconclusiveChecks: [...pending].map(format), violations,
      relevantEventIds: [...new Set(violations.flatMap(v => v.eventIds))], metrics,
      explanation: status === 'pass' ? 'All required invariants passed.' :
        `${status === 'incomplete' ? 'Execution is incomplete. ' : ''}${violations.length} finding(s).`})
  }
  let s
  try { s = validateScenario(contract) } catch {
    fail('EventSchema', 'Invalid scenario contract')
    return verdict(null, false, Object.keys(checks))
  }
  const trace = validateTrace(s, evidence, fail)
  if (!trace) return verdict(null, false, Object.keys(checks))
  const {events, byId, children, grouped} = trace
  const global = grouped.get(null) ?? [], end = events.at(-1)
  validateTaskLedger(evidence, s, events, byId, end, fail)
  const sealed = global.length === 2 && global[0] === events[0] && global[1] === end &&
    global[0].type === 'RunStarted' && global[0].virtualMs === 0 &&
    end.type === 'RunEnded' && end.payload.complete === (end.payload.reason === null) &&
    end.payload.processed <= s.limits.maxEvents
  const complete = Boolean(sealed && end.payload.complete)
  if (!complete) fail('ExecutionComplete', sealed ? `Execution stopped: ${end.payload.reason}` :
    'Missing or invalid run boundary', end ? [end] : [])

  const known = new Map(s.orders.map(o => [o.id, o]))
  const owners = new Map(), confirmedSeats = new Map(), charges = new Map(), keyed = new Map()
  const declines = new Set(s.faults.filter(f => f.type === 'decline').map(f => f.orderId))
  const faults = new Map(), outages = s.faults.filter(f => f.type === 'unavailable')
  for (const f of s.faults) {
    faults.set(`${f.type}/${f.orderId}/${f.attempt ?? f.atMs ?? ''}`, f)
  }
  const expected = new Map(), seenArrivals = [], restartSeen = new Set()
  const child = (e, ...types) => (children.get(e.eventId) ?? []).filter(c => types.includes(c.type))
  const count = (e, types, n, label) => {
    const matching = child(e, ...types)
    if (matching.length > n || (complete && matching.length !== n))
      fail('Protocol', label, [e, ...matching])
    return matching
  }
  for (const e of events) {
    if (e.orderId === null) continue
    const o = known.get(e.orderId), p = byId.get(e.parentEventId)
    if (!o || e.entityId !== o.buyerId || e.seatId !== o.seatId) {
      fail('Associations', 'Event does not match the contract buyer, order and seat', [e])
      if (!o) continue
    }
    if (e.payload.amountMinor !== undefined && e.payload.amountMinor !== o.amountMinor)
      fail('PaymentAmount', 'Amount differs from the contract amount', [e])
    if (e.type === 'OrderArrived') {
      seenArrivals.push(e.orderId)
      if (e.virtualMs !== o.atMs) fail('Protocol', 'Incorrect arrival timestamp', [e])
      const available = !owners.has(o.seatId)
      expected.set(o.id, available)
      const reservations = count(e, ['SeatReserved', 'ReservationRejected'], 1, 'Arrival needs one reservation decision')
      if (reservations.some(r => r.type !== (available ? 'SeatReserved' : 'ReservationRejected') ||
          r.virtualMs !== e.virtualMs)) fail('SeatConflict', 'Reservation decision contradicts seat availability', [e, ...reservations])
      if (available) owners.set(o.seatId, o.id)
    } else if (e.type === 'ReservationReleased') {
      if (owners.get(o.seatId) !== o.id || !declines.has(o.id) || confirmedSeats.has(o.seatId))
        fail('SeatConflict', 'Release is not authorized by the seat state', [e])
      else owners.delete(o.seatId)
    } else if (e.type === 'PaymentRequested') {
      if (owners.get(o.seatId) !== o.id || expected.get(o.id) !== true)
        fail('RejectedReservationCharged', 'Payment requested without a valid reservation', [e])
      const outcomes = count(e, ['PaymentCommitted', 'PaymentReused', 'PaymentRejected'], 1,
        'Payment request needs exactly one provider outcome')
      for (const result of outcomes) {
        if (result.attemptId !== e.attemptId || result.virtualMs !== e.virtualMs + s.provider.processMs)
          fail('Protocol', 'Provider outcome has wrong attempt or processing time', [e, result])
      }
    } else if (['PaymentCommitted', 'PaymentReused', 'PaymentRejected'].includes(e.type)) {
      const key = p?.payload.key
      const original = keyed.get(key)
      if (e.type === 'PaymentCommitted') {
        if (expected.get(o.id) !== true || owners.get(o.seatId) !== o.id)
          fail('RejectedReservationCharged', 'Charge committed without an accepted reservation', [e])
        if (charges.has(e.chargeId)) fail('Protocol', 'Charge identifier was reused', [charges.get(e.chargeId), e])
        if (s.provider.atomicKeys && original) fail('Protocol', 'Atomic key committed twice', [original, e])
        charges.set(e.chargeId, e)
        keyed.set(key, e)
      } else if (e.type === 'PaymentReused' && (!s.provider.atomicKeys || original?.chargeId !== e.chargeId ||
          original.orderId !== o.id || original.payload.amountMinor !== e.payload.amountMinor)) {
        fail('Protocol', 'Key reuse has no matching original charge', [original, e])
      }
      const expectedOutcome = s.provider.atomicKeys && original ? (original.orderId === o.id ? 'reused' : 'key-conflict') :
        declines.has(o.id) ? 'declined' : outages.some(f => e.virtualMs >= f.atMs && e.virtualMs < f.endMs) ?
          'unavailable' : 'committed'
      if (e.payload.outcome !== expectedOutcome) fail('Protocol', 'Provider outcome contradicts environment or ledger', [e])
      count(e, ['ResponseDispatched'], 1, 'Provider outcome needs a dispatch')
    } else if (e.type === 'ResponseDispatched') {
      if (p?.payload.outcome !== e.payload.outcome || p?.chargeId !== e.chargeId ||
          p?.attemptId !== e.attemptId || p?.virtualMs !== e.virtualMs)
        fail('Protocol', 'Dispatch does not match the provider outcome', [p, e])
      const fault = name => faults.get(`${name}/${o.id}/${e.attemptId}`)
      const dropped = Boolean(fault('drop')), duplicate = fault('duplicate')
      const delivery = e.virtualMs + (e.attemptId === 1 ? s.provider.ackMs : s.provider.retryAckMs) +
        (fault('delay')?.delayMs ?? 0)
      const deliveries = count(e, ['ResponseReceived', 'ResponseLost'], dropped || !duplicate ? 1 : 2,
        'Dispatch has the wrong number of delivery outcomes')
      const request = byId.get(p?.parentEventId)
      for (const [i, d] of deliveries.entries()) {
        const restart = s.faults.some(f => f.type === 'restart' && f.orderId === o.id &&
          (f.atMs > request?.virtualMs || (f.atMs === request?.virtualMs && request.priority === 0)) &&
          f.atMs <= d.virtualMs)
        const lost = dropped || restart
        if (d.virtualMs !== (dropped ? e.virtualMs : delivery + i * (duplicate?.delayMs ?? 0)) ||
            d.chargeId !== e.chargeId || d.attemptId !== e.attemptId ||
            (lost ? d.type !== 'ResponseLost' || d.payload.reason !== (dropped ? 'injected' : 'restart') :
              d.type !== 'ResponseReceived' || d.payload.outcome !== e.payload.outcome))
          fail('Protocol', 'Delivery contradicts dispatch timing, worker epoch or injected fault', [e, d])
      }
    } else if (e.type === 'WorkerRestarted') {
      const key = `restart/${o.id}/${e.virtualMs}`
      if (!faults.has(key) || restartSeen.has(key))
        fail('Protocol', 'Restart was not scheduled in the contract', [e])
      restartSeen.add(key)
    } else if (e.type === 'LookupRequested') {
      count(e, ['LookupResult', 'LookupLost'], 1, 'Lookup needs exactly one response')
    } else if (e.type === 'LookupResult') {
      const c = charges.get(e.chargeId)
      if (p?.virtualMs + s.provider.lookupMs !== e.virtualMs ||
          (!s.provider.lookup ? e.payload.outcome !== 'unsupported' || e.chargeId !== null :
            e.payload.outcome === 'found' ? c?.orderId !== o.id :
              e.payload.outcome !== 'not-found' || e.chargeId !== null ||
              (grouped.get(o.id) ?? []).some(x => x.type === 'PaymentCommitted' && x.sequence < e.sequence))) {
        fail('Protocol', 'Lookup result does not match provider capabilities or recorded charges', [e, c])
      }
    } else if (e.type === 'LookupLost') {
      const restart = s.faults.some(f => f.type === 'restart' && f.orderId === o.id &&
        f.atMs > p?.virtualMs && f.atMs <= e.virtualMs)
      const terminal = (grouped.get(o.id) ?? []).some(x => ['TicketIssued', 'OrderDeclined'].includes(x.type) &&
        x.sequence < e.sequence)
      if ((e.payload.reason === 'restart' ? !restart : !terminal) ||
          e.virtualMs !== p?.virtualMs + s.provider.lookupMs)
        fail('Protocol', 'Lookup loss is not justified by worker or order state', [e])
    } else if (e.type === 'TicketIssued') {
      const charge = charges.get(e.chargeId)
      if (!charge || charge.orderId !== o.id || charge.seatId !== e.seatId || charge.entityId !== e.entityId)
        fail('MissingCharge', 'Ticket lacks a prior matching charge', [e, charge])
      if (p?.chargeId !== e.chargeId || (p?.type === 'LookupResult' ? p.payload.outcome !== 'found' : !positive(p)))
        fail('Protocol', 'Ticket lacks a matching successful response or lookup', [e, p])
      if (s.requirements.requireAck && !(p?.type === 'ResponseReceived' && positive(p) && p.chargeId === e.chargeId)) {
        const ack = (grouped.get(o.id) ?? []).find(x => x.type === 'ResponseReceived' && positive(x) &&
          x.chargeId === e.chargeId && x.sequence < e.sequence)
        if (!ack) fail('MissingAcknowledgment', 'Contract requires a provider acknowledgment before ticket issuance', [e, p])
      }
      if (owners.get(o.seatId) !== o.id || (confirmedSeats.has(o.seatId) && confirmedSeats.get(o.seatId).orderId !== o.id))
        fail('SeatConflict', 'Ticket conflicts with seat ownership', [confirmedSeats.get(o.seatId), e])
      confirmedSeats.set(o.seatId, e)
    } else if (e.type === 'OrderDeclined') {
      if (!declines.has(o.id) || p?.payload.outcome !== 'declined' || p?.attemptId !== e.attemptId)
        fail('PermanentDecline', 'Declined terminal state lacks a valid permanent decline response', [e, p])
      count(e, ['ReservationReleased'], 1, 'Permanent decline needs a reservation release')
    }
  }
  if (seenArrivals.some((id, i) => id !== s.orders[i]?.id) || (complete && seenArrivals.length !== s.orders.length))
    fail('Protocol', 'Arrivals do not match the contract schedule')

  let successfulOrders = 0, rejectedReservations = 0, failedPayments = 0, unresolvedOrders = 0
  let duplicateCharges = 0, confirmedTickets = 0, providerCalls = 0, retryCount = 0, recoveryEligibleOrders = 0
  const latencies = [], recoveries = []
  for (const o of s.orders) {
    const entries = grouped.get(o.id) ?? [], of = type => entries.filter(e => e.type === type)
    const commits = of('PaymentCommitted'), tickets = of('TicketIssued'), declined = of('OrderDeclined')
    const requests = of('PaymentRequested'), rejects = of('ReservationRejected'), reserved = of('SeatReserved')
    const timeouts = of('Timeout'), lookups = of('LookupRequested')
    const terminal = [...tickets, ...declined].sort((a, b) => a.sequence - b.sequence)[0]
    const accepted = expected.get(o.id)
    providerCalls += requests.length + lookups.length
    retryCount += requests.filter(e => e.attemptId > 1).length
    confirmedTickets += tickets.length
    duplicateCharges += Math.max(0, commits.length - 1)
    if (commits.length > 1) fail('DuplicateCharges', 'Order has more than one committed charge', commits)
    if (tickets.length > 1) fail('DuplicateTicket', 'Order has more than one ticket', tickets)
    if (declined.length > 1 || (declined.length && tickets.length))
      fail('PermanentDecline', 'Order has conflicting or duplicate terminal outcomes', [...declined, ...tickets])
    if (declines.has(o.id) && (commits.length || tickets.length))
      fail('PermanentDecline', 'Permanently declined order was charged or ticketed', [...commits, ...tickets])
    if (rejects.length && commits.length) fail('RejectedReservationCharged', 'Rejected reservation was charged', [...rejects, ...commits])
    if (requests.length > s.client.retryBudget + 1 || requests.some((e, i) => e.attemptId !== i + 1))
      fail('RetryBudget', 'Attempt sequence or retry budget was exceeded', requests, o.id)
    if (requests.some(e => (terminal && terminal.sequence < e.sequence) ||
      (e.attemptId === 1 ? byId.get(e.parentEventId)?.type !== 'SeatReserved' :
        byId.get(e.parentEventId)?.attemptId !== e.attemptId - 1)))
      fail('Protocol', 'Request was issued after terminal state or without the prior attempt', requests, o.id)
    if (timeouts.some(e => (terminal && terminal.sequence < e.sequence) ||
      (byId.get(e.parentEventId)?.type === 'PaymentRequested' &&
        byId.get(e.parentEventId).attemptId !== e.attemptId) ||
      e.virtualMs < (byId.get(e.parentEventId)?.virtualMs ?? 0) + s.client.timeoutMs ||
      e.virtualMs > (byId.get(e.parentEventId)?.virtualMs ?? 0) + s.client.timeoutMs * 4))
      fail('Protocol', 'Timeout violates request lineage, timer bounds or terminal state', timeouts, o.id)
    const restarts = of('WorkerRestarted')
    if (restarts.some((e, i) => e.payload.epoch !== i + 1))
      fail('Protocol', 'Worker epoch did not increase monotonically', restarts, o.id)
    if (complete && accepted && (!reserved.length || !requests.length))
      fail('Protocol', 'Accepted arrival needs a reservation and payment attempt', entries.slice(0, 2), o.id)
    if (accepted && !declines.has(o.id)) recoveryEligibleOrders++
    if (rejects.length) rejectedReservations++
    if (declined.length) failedPayments++
    if (!rejects.length && !terminal) {
      unresolvedOrders++
      if (complete) fail('UnresolvedOrder', 'No required terminal outcome', entries.slice(-3), o.id)
    }
    if (complete && s.requirements.requireAck && accepted && commits.length && !tickets.length &&
        !of('ResponseReceived').some(e => positive(e) && e.virtualMs - o.atMs <= s.requirements.deadlineMs))
      fail('MissingAcknowledgment', 'No successful acknowledgment by the required deadline', commits, o.id)
    if (terminal && terminal.virtualMs - o.atMs > s.requirements.deadlineMs)
      fail('Deadline', 'Order finished after its arrival-relative deadline', [terminal])
    if (tickets.length) {
      successfulOrders++
      latencies.push(tickets[0].virtualMs - o.atMs)
      if (timeouts.length && timeouts[0].sequence < tickets[0].sequence)
        recoveries.push(tickets[0].virtualMs - timeouts[0].virtualMs)
    }
  }
  if (complete) for (const f of s.faults) {
    if (f.type === 'restart' && expected.get(f.orderId) && f.atMs >= known.get(f.orderId).atMs &&
        !restartSeen.has(`restart/${f.orderId}/${f.atMs}`))
      fail('Protocol', 'A scheduled worker restart is missing', [], f.orderId)
  }
  latencies.sort((a, b) => a - b)
  recoveries.sort((a, b) => a - b)
  return verdict({totalOrders: s.orders.length, successfulOrders, rejectedReservations, failedPayments,
    unresolvedOrders, committedCharges: events.filter(e => e.type === 'PaymentCommitted').length, duplicateCharges,
    confirmedTickets, providerCalls, retryCount, completionDenominator: recoveryEligibleOrders,
    completionRate: recoveryEligibleOrders ? successfulOrders / recoveryEligibleOrders : null,
    virtualP50Ms: percentile(latencies, .5), virtualP95Ms: percentile(latencies, .95),
    virtualP99Ms: percentile(latencies, .99), virtualRecoveryP95Ms: percentile(recoveries, .95),
    recoverySamples: recoveries.length, executionComplete: complete}, !complete,
  complete ? [] : ['UnresolvedOrder', 'Deadline', 'MissingAcknowledgment', 'MissingCharge',
    'DuplicateCharges', 'DuplicateTicket', 'RetryBudget', 'PermanentDecline', 'SeatConflict',
    'RejectedReservationCharged', 'Protocol'])
}
