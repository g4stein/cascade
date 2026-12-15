import {integer} from '../simulation/scheduler.mjs'

export const isObject = x => x !== null && typeof x === 'object' &&
  [null, Object.prototype].includes(Object.getPrototypeOf(x))
export const exact = (x, keys) => isObject(x) && Object.keys(x).length === keys.length &&
  keys.every(k => Object.hasOwn(x, k))
export const id = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x)
export const ms = x => integer(x, 0, 600_000)
export const minor = x => integer(x, 1, 100_000_000)
export const list = (x, max) => Array.isArray(x) && x.length <= max &&
  Array.from(x).every((_, i) => Object.hasOwn(x, i))
export const freeze = x => {
  if (x && typeof x === 'object') {
    for (const value of Object.values(x)) freeze(value)
    Object.freeze(x)
  }
  return x
}
export const snapshot = x => freeze(structuredClone(x))

export function validateScenario(s) {
  const fail = message => { throw new Error(`Invalid scenario: ${message}`) }
  if (s?.schemaVersion === 1 && isObject(s.provider) &&
      Object.keys(s.provider).length === 5 && Object.hasOwn(s.provider, 'lookup')) {
    // Phase 2 scenarios implicitly used an instantaneous durable lookup.
    s = {...s, schemaVersion: 2, provider: {...s.provider, lookupMs: 0}}
  }
  if (!exact(s, ['schemaVersion', 'id', 'description', 'seed', 'timeUnit', 'buyerCount', 'seatCount',
    'seats', 'orders', 'provider', 'client', 'requirements', 'faults', 'limits']) ||
    s.schemaVersion !== 2 || s.timeUnit !== 'ms' || !id(s.id) ||
    typeof s.description !== 'string' || !s.description.trim() || s.description.length > 300 ||
    !integer(s.seed, 0, 0xffffffff)) fail('header or version')
  if (!list(s.seats, 1000) || !s.seats.length || s.seatCount !== s.seats.length ||
      !s.seats.every(id) || new Set(s.seats).size !== s.seats.length) fail('seats')
  if (!list(s.orders, 2000) || !s.orders.length || s.buyerCount !== s.orders.length) fail('buyer count')
  const orders = new Set(), buyers = new Set(), seats = new Set(s.seats)
  let preceding = 0
  for (const o of s.orders) {
    if (!exact(o, ['id', 'buyerId', 'atMs', 'seatId', 'amountMinor']) || !id(o.id) ||
        !id(o.buyerId) || orders.has(o.id) || buyers.has(o.buyerId) || !ms(o.atMs) ||
        o.atMs < preceding || !seats.has(o.seatId) || !minor(o.amountMinor)) fail('order or arrival sequence')
    orders.add(o.id)
    buyers.add(o.buyerId)
    preceding = o.atMs
  }
  const {provider: p, client: c, requirements: r, limits: l, faults: f} = s
  if (!exact(p, ['processMs', 'ackMs', 'retryAckMs', 'atomicKeys', 'lookup', 'lookupMs']) ||
      !ms(p.processMs) || !p.processMs || !ms(p.ackMs) || !ms(p.retryAckMs) ||
      typeof p.atomicKeys !== 'boolean' || typeof p.lookup !== 'boolean' || !ms(p.lookupMs)) fail('provider')
  if (!exact(c, ['timeoutMs', 'retryBudget']) || !ms(c.timeoutMs) || !c.timeoutMs ||
      !integer(c.retryBudget, 0, 5)) fail('client defaults')
  if (!exact(r, ['deadlineMs', 'requireAck']) || !ms(r.deadlineMs) || !r.deadlineMs ||
      typeof r.requireAck !== 'boolean') fail('requirements')
  if (!exact(l, ['maxVirtualMs', 'maxEvents']) || !ms(l.maxVirtualMs) ||
      !integer(l.maxEvents, 1, 150_000)) fail('execution limits')
  if (!list(f, 4000)) fail('fault list')
  const keys = new Set()
  for (const fault of f) {
    const {type, orderId, attempt, atMs, endMs, delayMs} = fault ?? {}
    let key
    if (type === 'unavailable') {
      if (!exact(fault, ['type', 'atMs', 'endMs']) || !ms(atMs) || !ms(endMs) || endMs <= atMs)
        fail('unavailability window')
      key = `${type}/${atMs}/${endMs}`
    } else {
      if (!orders.has(orderId)) fail('fault order')
      if (type === 'restart') {
        if (!exact(fault, ['type', 'orderId', 'atMs']) || !ms(atMs)) fail('restart')
        key = `${type}/${orderId}/${atMs}`
      } else if (type === 'decline') {
        if (!exact(fault, ['type', 'orderId'])) fail('decline')
        key = `${type}/${orderId}`
      } else {
        if (!['delay', 'drop', 'duplicate'].includes(type) || !integer(attempt, 1, 6) ||
            !exact(fault, type === 'drop' ? ['type', 'orderId', 'attempt'] :
              ['type', 'orderId', 'attempt', 'delayMs']) || (type !== 'drop' && !ms(delayMs))) fail('response fault')
        key = `${type}/${orderId}/${attempt}`
      }
    }
    if (keys.has(key)) fail('duplicate fault')
    keys.add(key)
  }
  return snapshot(s)
}
