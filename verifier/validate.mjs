import {exact, id, list, minor} from '../scenarios/schema.mjs'
import {compare, integer} from '../simulation/scheduler.mjs'
import {ENGINE_VERSION} from '../simulation/trace.mjs'

const any = (...values) => value => values.includes(value)
const nonnegative = x => integer(x, 0, Number.MAX_SAFE_INTEGER)
const positive = x => integer(x, 1, Number.MAX_SAFE_INTEGER)
const eventId = x => typeof x === 'string' && /^E\d{1,6}$/.test(x)
const chargeId = x => typeof x === 'string' && /^C[1-9]\d{0,5}$/.test(x)
const key = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(\/[1-6])?$/.test(x)
const rejection = ['declined', 'unavailable', 'key-conflict']
const response = {outcome: any('committed', 'reused', ...rejection)}
// [allowed parent types, payload schema, attempt/charge field modes]
const spec = {
  RunStarted: [[], {}],
  RunEnded: [['RunStarted'], {complete: any(true, false),
    reason: any(null, 'duration-limit', 'scheduler-limit', 'trace-limit'), processed: nonnegative}],
  OrderArrived: [['RunStarted'], {amountMinor: minor}],
  SeatReserved: [['OrderArrived'], {}],
  ReservationRejected: [['OrderArrived'], {}],
  PaymentRequested: [['SeatReserved', 'Timeout'], {key, amountMinor: minor}, 'required'],
  PaymentCommitted: [['PaymentRequested'], {outcome: any('committed'), amountMinor: minor}, 'required', 'required'],
  PaymentReused: [['PaymentRequested'], {outcome: any('reused'), amountMinor: minor}, 'required', 'required'],
  PaymentRejected: [['PaymentRequested'], {outcome: any(...rejection), amountMinor: minor}, 'required'],
  ResponseDispatched: [['PaymentCommitted', 'PaymentReused', 'PaymentRejected'], response, 'required', 'optional'],
  ResponseReceived: [['ResponseDispatched'], response, 'required', 'optional'],
  ResponseLost: [['ResponseDispatched'], {reason: any('injected', 'restart')}, 'required', 'optional'],
  Timeout: [['PaymentRequested', 'WorkerRestarted'], {}, 'required'],
  WorkerRestarted: [['SeatReserved'], {epoch: positive}],
  LookupRequested: [['Timeout'], {}],
  LookupResult: [['LookupRequested'], {outcome: any('found', 'unsupported', 'not-found')}, null, 'optional'],
  LookupLost: [['LookupRequested'], {reason: any('restart', 'terminal')}],
  RetryExhausted: [['Timeout'], {}],
  TicketIssued: [['ResponseReceived', 'LookupResult'], {}, 'optional', 'required'],
  OrderDeclined: [['ResponseReceived'], {}, 'required'],
  ReservationReleased: [['OrderDeclined'], {}]
}
const fields = ['schemaVersion', 'runId', 'eventId', 'sequence', 'virtualMs', 'priority', 'insertion',
  'type', 'entityId', 'orderId', 'attemptId', 'chargeId', 'seatId', 'parentEventId', 'payload']
const optional = (x, mode, validate) => x === null ? mode !== 'required' : Boolean(mode) && validate(x)
const priorities = {
  RunStarted: [0], RunEnded: [255], OrderArrived: [0], SeatReserved: [0], ReservationRejected: [0],
  PaymentRequested: [0, 4], WorkerRestarted: [1], PaymentCommitted: [2], PaymentReused: [2],
  PaymentRejected: [2], ResponseDispatched: [2], ResponseLost: [2, 3], ResponseReceived: [3],
  Timeout: [4], LookupRequested: [4], LookupResult: [5], LookupLost: [5], RetryExhausted: [4], TicketIssued: [3, 5],
  OrderDeclined: [3], ReservationReleased: [3]
}
const crossAction = new Set(['OrderArrived', 'WorkerRestarted', 'PaymentCommitted', 'PaymentReused',
  'PaymentRejected', 'ResponseReceived', 'Timeout', 'LookupResult', 'LookupLost', 'RunEnded'])

export function validateTrace(scenario, evidence, fail) {
  const events = evidence?.events
  if (evidence?.engineVersion !== ENGINE_VERSION || typeof evidence.runId !== 'string' ||
      !evidence.runId.length || evidence.runId.length > 150 || !list(events, scenario.limits.maxEvents + 1)) {
    fail('EventSchema', 'Malformed trace envelope or unsupported engine version')
    return null
  }
  const byId = new Map(), children = new Map(), grouped = new Map(), actions = new Map()
  let malformed = false
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    const def = typeof e?.type === 'string' && Object.hasOwn(spec, e.type) && spec[e.type]
    const global = e?.type === 'RunStarted' || e?.type === 'RunEnded'
    if (!exact(e, fields) || !def || e.schemaVersion !== 1 || e.runId !== evidence.runId ||
        !eventId(e.eventId) || !nonnegative(e.sequence) || !integer(e.virtualMs, 0, scenario.limits.maxVirtualMs) ||
        !integer(e.priority, 0, 255) || !nonnegative(e.insertion) ||
        (global ? e.orderId !== null || e.seatId !== null || e.entityId !== e.runId :
          !id(e.orderId) || !id(e.seatId) || !id(e.entityId)) ||
        !optional(e.attemptId, def[2], n => integer(n, 1, 6)) || !optional(e.chargeId, def[3], chargeId) ||
        (e.parentEventId !== null && !eventId(e.parentEventId)) ||
        !exact(e.payload, Object.keys(def[1])) ||
        !Object.entries(def[1]).every(([k, validator]) => validator(e.payload[k]))) {
      fail('EventSchema', `Invalid event at index ${i}`, eventId(e?.eventId) ? [e] : [])
      malformed = true
      continue
    }
    if (e.sequence !== i || e.eventId !== `E${i}` || !priorities[e.type].includes(e.priority) ||
        (byId.has(events[i - 1]?.eventId) && compare(events[i - 1], e) > 0)) {
      fail('EventOrdering', `Invalid trace order at index ${i}`, [e])
    }
    if (!global) {
      const first = actions.get(e.insertion)
      if (first && (compare(first, e) !== 0 || first.orderId !== e.orderId))
        fail('EventOrdering', 'Scheduler insertion was reused across incompatible actions', [first, e])
      if (!first) actions.set(e.insertion, e)
    }
    if (byId.has(e.eventId)) fail('UniqueEventId', 'Event identifier was reused', [byId.get(e.eventId), e])
    const parent = byId.get(e.parentEventId)
    if (e.type === 'RunStarted' ? e.parentEventId !== null :
      !parent || !def[0].includes(parent.type) || parent.virtualMs > e.virtualMs ||
      (parent.orderId !== null && parent.orderId !== e.orderId)) {
      fail('Causality', 'Parent must be a compatible earlier event', [e, parent])
    } else if (parent && !crossAction.has(e.type) && !(e.type === 'ResponseLost' && e.priority === 3) &&
        compare(parent, e) !== 0) {
      fail('Causality', 'Synchronous consequence is outside the action of its cause', [parent, e])
    }
    byId.set(e.eventId, e)
    if (!children.has(e.parentEventId)) children.set(e.parentEventId, [])
    children.get(e.parentEventId).push(e)
    if (!grouped.has(e.orderId)) grouped.set(e.orderId, [])
    grouped.get(e.orderId).push(e)
  }
  return malformed ? null : {events, byId, children, grouped}
}
