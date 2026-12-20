import {Scheduler, integer} from '../../simulation/scheduler.mjs'
import {recorder} from '../../simulation/trace.mjs'
import {paymentProvider} from '../../providers/payment.mjs'
import {identifier, validateCheckoutScenario} from './scenario.mjs'

// Match kernel precedence for compatible tasks. All new requests/lookup/timers
// schedule strictly in the future; a same-time reply may follow its commit.
const priorities = {arrival: 0, process: 2, reply: 3, timer: 4, lookup: 5}
const stop = Symbol('stop checkout execution')

export function assertAdapter(module) {
  if (module?.adapterVersion !== 1 || typeof module.startCheckout !== 'function')
    throw new Error('Adapter must export adapterVersion = 1 and startCheckout(order, checkout)')
}

export function executeCheckout(input, module) {
  const scenario = validateCheckoutScenario(input)
  assertAdapter(module)
  const {order, timeoutMs, provider: config, limits} = scenario
  const queue = new Scheduler()
  const provider = paymentProvider({atomicKeys: true, lookup: config.lookupMs !== null})
  const trace = recorder(`checkout-v1/${scenario.id}`)
  const start = trace.record({virtualMs: 0, priority: 0, insertion: 0}, 'RunStarted', null)
  const timers = new Map(), observations = new Map()
  let task, active = false, stopReason = null, parent = start, scheduled = 0, processed = 0, attempt = 0
  const abort = (kind, message) => {
    stopReason ??= {kind, message}
    throw stop
  }
  const invoke = (fn, args) => {
    active = true
    try {
      if (stopReason) throw stop
      const result = Reflect.apply(fn, undefined, args)
      if (result !== undefined) {
        // Prevent native rejected promises from escaping this failed execution.
        if (result instanceof Promise) result.catch(() => {})
        abort('unsupported-operation', 'Callbacks must return undefined, not promises or values')
      }
      if (stopReason) throw stop
    } catch (error) {
      if (error !== stop) abort('adapter-error', 'Checkout callback threw an exception')
      throw error
    } finally { active = false }
  }
  const guard = () => {
    if (!active) {
      // No capability remains active after the callback.
      throw new Error('Checkout dependencies can only be called during a harness callback')
    }
    if (stopReason) throw stop
  }
  const callable = fn => {
    if (typeof fn !== 'function' || ['AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction'].includes(
      Object.prototype.toString.call(fn).slice(8, -1)))
      abort('unsupported-operation', 'Expected a synchronous callback')
  }
  const schedule = (time, type, cause, data) => {
    if (++scheduled > limits.maxTasks) abort('resource-limit', 'Scheduler task budget exhausted')
    queue.schedule(time, priorities[type], type, order.id, cause, data)
  }
  const emit = (type, cause = parent, payload = {}, attemptId = null, chargeId = null) => {
    if (trace.length >= limits.maxTasks * 5) abort('resource-limit', 'Trace event budget exhausted')
    return trace.record(task, type, order, cause, payload, attemptId, chargeId)
  }
  const checkout = Object.freeze({
    timeoutMs, supportsLookup: config.lookupMs !== null,
    now() { guard(); return task.virtualMs },
    after(delayMs, fn) {
      guard(); callable(fn)
      if (!integer(delayMs, 1, 50_000)) abort('unsupported-operation', 'after() requires a positive integer delay up to 50000 ms')
      const token = Object.freeze({})
      const timer = emit('TimerScheduled', parent, {delayMs})
      timers.set(token, timer)
      schedule(task.virtualMs + delayMs, 'timer', timer, {token, fn})
      return token
    },
    cancel(token) {
      guard()
      const event = timers.get(token)
      if (event === undefined) abort('unsupported-operation', 'Unknown timer handle')
      if (event === null) return
      timers.set(token, null)
      emit('TimerCancelled', parent, {timerEventId: event})
    },
    pay(key, acknowledge) {
      guard(); callable(acknowledge)
      if (!identifier(key)) abort('unsupported-operation', 'pay() requires a nonempty idempotency key (see adapter contract)')
      const n = ++attempt
      const requested = emit('PaymentRequested', parent, {key, amountMinor: order.amountMinor}, n)
      schedule(task.virtualMs + config.processMs, 'process', requested, {key, n, acknowledge})
    },
    lookup(receive) {
      guard(); callable(receive)
      if (config.lookupMs === null) abort('unsupported-operation', 'Ledger lookup is unavailable')
      const requested = emit('LookupRequested')
      schedule(task.virtualMs + config.lookupMs, 'lookup', requested, {receive})
    },
    issueReceipt(chargeId) {
      guard()
      if (!identifier(chargeId)) abort('unsupported-operation', 'issueReceipt() requires a charge identifier')
      // Record the effect, including bad associations or duplicate issuance.
      emit('TicketIssued', parent, {observationEventId: observations.get(chargeId) ?? null}, null, chargeId)
    },
    fail(reason) {
      guard()
      if (!['declined', 'payment-unconfirmed'].includes(reason))
        abort('unsupported-operation', 'Unsupported checkout failure reason')
      emit('CheckoutFailed', parent, {reason})
    }
  })
  function deliver(fn, outcome, chargeId) {
    if (chargeId) observations.set(chargeId, parent)
    invoke(fn, [Object.freeze({outcome, chargeId})])
  }
  try {
    callable(module.startCheckout)
    schedule(0, 'arrival', start)
    while (queue.size) {
      const pending = queue.peek()
      if (pending.type === 'timer' && timers.get(pending.data.token) === null) {
        queue.next()
        continue
      }
      if (pending.virtualMs > limits.maxVirtualMs) abort('resource-limit', 'Virtual duration limit exceeded')
      task = queue.next()
      processed++
      parent = task.parentEventId
      const {data, virtualMs} = task
      switch (task.type) {
        case 'arrival':
          parent = emit('OrderArrived', start, {amountMinor: order.amountMinor})
          invoke(module.startCheckout, [order, checkout])
          break
        case 'process': {
          // Decline is permanent in this preset, like the existing provider fault.
          const {outcome, charge} = provider.process(data.key, order, config.firstResponse === 'decline' ? 'declined' : null)
          const chargeId = charge?.id ?? null
          const result = emit(outcome === 'committed' ? 'PaymentCommitted' :
            outcome === 'reused' ? 'PaymentReused' : 'PaymentRejected',
          parent, {outcome, amountMinor: order.amountMinor}, data.n, chargeId)
          const dispatched = emit('ResponseDispatched', result, {outcome}, data.n, chargeId)
          if (data.n === 1 && config.firstResponse === 'drop')
            emit('ResponseLost', dispatched, {}, data.n, chargeId)
          else schedule(virtualMs - config.processMs + (data.n === 1 ? config.firstAckMs : config.retryAckMs),
            'reply', dispatched, {...data, outcome, chargeId})
          break
        }
        case 'reply':
          parent = emit('ResponseReceived', parent, {outcome: data.outcome}, data.n, data.chargeId)
          deliver(data.acknowledge, data.outcome, data.chargeId)
          break
        case 'timer':
          timers.set(data.token, null)
          parent = emit('TimerFired')
          invoke(data.fn, [])
          break
        case 'lookup': {
          const {outcome, charge} = provider.lookup(order.id)
          parent = emit('LookupResult', parent, {outcome}, null, charge?.id ?? null)
          deliver(data.receive, outcome, charge?.id ?? null)
          break
        }
      }
    }
  } catch (error) {
    if (error !== stop) throw error
  }
  trace.record({virtualMs: task?.virtualMs ?? 0, priority: 255, insertion: task?.insertion ?? 0},
    'RunEnded', null, start, {complete: !stopReason, reason: stopReason, processed})
  return Object.freeze({scenario, events: trace.finish()})
}
