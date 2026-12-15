import {freeze} from '../scenarios/schema.mjs'

function upperBound(events, ms) {
  let lo = 0, hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (events[mid].virtualMs <= ms) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function visibleEventCount(events, state) {
  return state.clip == null ? upperBound(events, state.virtualMs) : Math.min(events.length, state.clip + 1)
}

// Pass immutable simulator executions. The host supplies elapsed *virtual* time
// on advance; there are no timers, DOM dependencies, or writes to execution data.
export function playback(executions) {
  const timelines = new Map(executions.map(e => [e.policy.id, e.events]))
  if (!timelines.size || timelines.size !== executions.length) throw new Error('Expected unique timelines')
  const maxMs = Math.max(...executions.map(e => e.events.at(-1)?.virtualMs ?? 0))
  const initial = freeze({playing: false, virtualMs: 0, policyId: executions[0].policy.id,
    orderId: null, buyerId: null, clip: -1, inspected: null})
  const finiteTime = t => Number.isSafeInteger(t) && t >= 0
  const clamp = t => Math.min(maxMs, t)

  function reduce(state, action) {
    const events = timelines.get(state.policyId)
    const eventAt = index => ({...state, playing: false, clip: index,
      virtualMs: events[index]?.virtualMs ?? 0, inspected: events[index]?.eventId ?? null})
    let next
    switch (action.type) {
      case 'play': next = {...state, playing: state.virtualMs < maxMs}; break
      case 'pause': next = {...state, playing: false}; break
      case 'advance':
        if (!finiteTime(action.ms)) throw new Error('Invalid virtual time increment')
        if (!state.playing) return state
        next = {...state, virtualMs: clamp(state.virtualMs + action.ms), clip: null, inspected: null,
          playing: state.virtualMs + action.ms < maxMs}
        break
      case 'seek':
        if (!finiteTime(action.ms)) throw new Error('Invalid virtual seek')
        next = {...state, playing: false, virtualMs: clamp(action.ms), clip: null, inspected: null}
        break
      case 'step': {
        if (![1, -1].includes(action.direction)) throw new Error('Invalid step direction')
        const current = state.clip ?? upperBound(events, state.virtualMs) - 1
        next = eventAt(Math.max(-1, Math.min(events.length - 1, current + action.direction)))
        break
      }
      case 'inspect': {
        const i = events.findIndex(e => e.eventId === action.eventId)
        if (i < 0) throw new Error('Unknown event in selected timeline')
        next = eventAt(i)
        break
      }
      case 'select':
        if (action.policyId !== undefined && !timelines.has(action.policyId)) throw new Error('Unknown policy timeline')
        next = {...state, ...Object.fromEntries(['policyId', 'orderId', 'buyerId']
          .filter(k => action[k] !== undefined).map(k => [k, action[k]]))}
        if (next.policyId !== state.policyId) next = {...next, clip: null, inspected: null}
        break
      default: throw new Error('Unknown playback action')
    }
    return freeze(next)
  }

  function view(state) {
    return Array.from(timelines, ([policyId, events]) => {
      const focused = policyId === state.policyId
      const visibleCount = focused ? visibleEventCount(events, state) : upperBound(events, state.virtualMs)
      const seats = new Map(), charges = [], tickets = [], selectedEvents = []
      for (let i = 0; i < visibleCount; i++) {
        const e = events[i]
        if (e.type === 'SeatReserved') seats.set(e.seatId, e.orderId)
        if (e.type === 'ReservationReleased') seats.delete(e.seatId)
        if (e.type === 'PaymentCommitted') charges.push(e)
        if (e.type === 'TicketIssued') tickets.push(e)
        if (e.orderId !== null && (state.orderId === null || e.orderId === state.orderId) &&
            (state.buyerId === null || e.entityId === state.buyerId)) selectedEvents.push(e)
      }
      return {policyId, virtualMs: state.virtualMs, visibleCount, seatOwners: Object.fromEntries(seats),
        charges, tickets, selectedEvents, inspected: focused && state.inspected ? events[state.clip] : null}
    })
  }
  return {initial, reduce, view}
}
