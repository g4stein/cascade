import {Scheduler} from './scheduler.mjs'
import {ENGINE_VERSION, recorder} from './trace.mjs'
import {validateScenario} from '../scenarios/schema.mjs'
import {validatePolicy} from '../policies/schema.mjs'
import {paymentProvider} from '../providers/payment.mjs'
import {inventory} from '../providers/inventory.mjs'

const priority = {arrival: 0, restart: 1, process: 2, reply: 3, timeout: 4, lookup: 5}
const LIMIT = Symbol('trace event limit')

export function simulate(input, proposal) {
  const scenario = validateScenario(input), policy = validatePolicy(proposal)
  const {provider: config, client, limits} = scenario
  const queue = new Scheduler(), provider = paymentProvider(config), seats = inventory(scenario.seats)
  const runId = `${scenario.id}/${scenario.seed}/${policy.id}`
  const trace = recorder(runId), state = new Map()
  const indexed = new Map(), declined = new Set(), outages = []
  for (const f of scenario.faults) {
    if (f.type === 'decline') declined.add(f.orderId)
    else if (f.type === 'unavailable') outages.push(f)
    else if (f.type !== 'restart') {
      const key = `${f.orderId}/${f.attempt}`
      if (!indexed.has(key)) indexed.set(key, {})
      indexed.get(key)[f.type] = f
    }
  }
  const schedule = (t, type, order, parent, data) =>
    queue.schedule(t, priority[type], type, order?.id, parent, data)
  const initial = {virtualMs: 0, priority: 0, insertion: 0}
  const start = trace.record(initial, 'RunStarted', null)
  for (const o of scenario.orders) schedule(o.atMs, 'arrival', o, start, o)
  for (const f of scenario.faults) if (f.type === 'restart') {
    queue.schedule(f.atMs, priority.restart, 'restart', f.orderId, start)
  }
  let task = initial, processed = 0, reason = null
  const taskLedger = []
  const emit = (type, order, parent, payload, attemptId, chargeId) => {
    if (trace.length >= limits.maxEvents) throw LIMIT
    return trace.record(task, type, order, parent, payload, attemptId, chargeId)
  }
  const timeoutMs = client.timeoutMs * policy.timeoutMultiplier

  function request(s, parent) {
    const attemptId = ++s.attempts, {order, epoch} = s, t = task.virtualMs
    const key = policy.keyMode === 'order' ? order.id : `${order.id}/${attemptId}`
    const requested = emit('PaymentRequested', order, parent, {key, amountMinor: order.amountMinor}, attemptId)
    schedule(t + config.processMs, 'process', order, requested, {attemptId, key, epoch})
    schedule(t + timeoutMs, 'timeout', order, requested, {attemptId, epoch})
  }

  function confirm(s, parent, chargeId, attemptId = null) {
    emit('TicketIssued', s.order, parent, {}, attemptId, chargeId)
    s.terminal = true
  }

  try {
    while (queue.size) {
      if (queue.peek().virtualMs > limits.maxVirtualMs) { reason = 'duration-limit'; break }
      if (processed >= limits.maxEvents) { reason = 'scheduler-limit'; break }
      task = queue.next()
      processed++
      const firstEvent = trace.length
      try {
        const {virtualMs: t, parentEventId: parent, data} = task
        const s = state.get(task.entityId)
        if (task.type === 'arrival') {
        const order = data
        const arrival = emit('OrderArrived', order, parent, {amountMinor: order.amountMinor})
        if (!seats.reserve(order.seatId, order.id)) {
          emit('ReservationRejected', order, arrival)
          continue
        }
        const reserved = emit('SeatReserved', order, arrival)
        const accepted = {order, reserved, attempts: 0, epoch: 0, terminal: false}
        state.set(order.id, accepted)
        request(accepted, reserved)
        continue
      }
      if (!s) continue
      const {order} = s
      if (task.type === 'restart') {
        const restart = emit('WorkerRestarted', order, s.reserved, {epoch: ++s.epoch})
        if (!s.terminal) schedule(t + timeoutMs, 'timeout', order, restart,
          {attemptId: s.attempts, epoch: s.epoch})
      } else if (task.type === 'process') {
        const {attemptId, key, epoch} = data
        const failure = declined.has(order.id) ? 'declined' :
          outages.some(f => t >= f.atMs && t < f.endMs) ? 'unavailable' : null
        const {outcome, charge} = provider.process(key, order, failure)
        const chargeId = charge?.id ?? null
        const result = emit(outcome === 'committed' ? 'PaymentCommitted' :
          outcome === 'reused' ? 'PaymentReused' : 'PaymentRejected', order, parent,
        {outcome, amountMinor: order.amountMinor}, attemptId, chargeId)
        const fault = indexed.get(`${order.id}/${attemptId}`) ?? {}
        const dispatched = emit('ResponseDispatched', order, result, {outcome}, attemptId, chargeId)
        if (fault.drop) emit('ResponseLost', order, dispatched, {reason: 'injected'}, attemptId, chargeId)
        else {
          const replyMs = t + (attemptId === 1 ? config.ackMs : config.retryAckMs) + (fault.delay?.delayMs ?? 0)
          const response = {attemptId, epoch, outcome, chargeId}
          schedule(replyMs, 'reply', order, dispatched, response)
          if (fault.duplicate) schedule(replyMs + fault.duplicate.delayMs, 'reply', order, dispatched, response)
        }
      } else if (task.type === 'reply') {
        const {attemptId, chargeId, outcome, epoch} = data
        if (epoch !== s.epoch) {
          emit('ResponseLost', order, parent, {reason: 'restart'}, attemptId, chargeId)
          continue
        }
        const reply = emit('ResponseReceived', order, parent, {outcome}, attemptId, chargeId)
        if (s.terminal) continue
        if (chargeId) confirm(s, reply, chargeId, attemptId)
        else if (outcome === 'declined') {
          const failed = emit('OrderDeclined', order, reply, {}, attemptId)
          seats.release(order.seatId, order.id)
          emit('ReservationReleased', order, failed)
          s.terminal = true
        }
      } else if (task.type === 'timeout') {
        if (s.terminal || data.epoch !== s.epoch) continue
        const timer = emit('Timeout', order, parent, {}, data.attemptId)
        if (policy.recovery === 'lookup') {
          const lookup = emit('LookupRequested', order, timer)
          schedule(t + config.lookupMs, 'lookup', order, lookup,
            {attemptId: data.attemptId, epoch: data.epoch})
          continue
        }
        if (s.attempts <= client.retryBudget) request(s, timer)
        else emit('RetryExhausted', order, timer)
      } else if (task.type === 'lookup') {
        if (s.terminal || data.epoch !== s.epoch) {
          emit('LookupLost', order, parent, {reason: s.terminal ? 'terminal' : 'restart'})
          continue
        }
        const {outcome, charge} = provider.lookup(order.id)
        const result = emit('LookupResult', order, parent, {outcome}, null, charge?.id)
        if (charge) { confirm(s, result, charge.id); continue }
        if (s.attempts <= client.retryBudget) request(s, result)
        else emit('RetryExhausted', order, result)
      }
      } finally {
        taskLedger.push(Object.freeze({sequence: processed, virtualMs: task.virtualMs,
          priority: task.priority, insertion: task.insertion, type: task.type,
          eventIds: Object.freeze(Array.from({length: trace.length - firstEvent},
            (_, index) => `E${firstEvent + index}`))}))
      }
    }
  } catch (error) {
    if (error !== LIMIT) throw error
    reason = 'trace-limit'
  }
  const last = {virtualMs: task.virtualMs, priority: 255, insertion: task.insertion}
  trace.record(last, 'RunEnded', null, start, {complete: reason === null, reason, processed})
  return Object.freeze({engineVersion: ENGINE_VERSION, scenario, policy, runId,
    events: trace.finish(), taskLedger: Object.freeze(taskLedger)})
}
