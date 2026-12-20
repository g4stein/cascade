import {integer} from '../../simulation/scheduler.mjs'
import {exact, snapshot} from '../../scenarios/schema.mjs'

export const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/.test(value)

export function validateCheckoutScenario(s) {
  if (!exact(s, ['version', 'id', 'order', 'timeoutMs', 'deadlineMs', 'provider', 'limits']) ||
      s.version !== 1 || !identifier(s.id) ||
      !exact(s.order, ['id', 'buyerId', 'seatId', 'amountMinor']) ||
      ![s.order.id, s.order.buyerId, s.order.seatId].every(identifier) ||
      !integer(s.order.amountMinor, 1, 100_000_000) ||
      !integer(s.timeoutMs, 2, 10_000) || !integer(s.deadlineMs, 1, 50_000) ||
      !exact(s.provider, ['processMs', 'firstAckMs', 'retryAckMs', 'firstResponse', 'lookupMs']) ||
      !integer(s.provider.processMs, 1, 10_000) ||
      ![s.provider.firstAckMs, s.provider.retryAckMs].every(ms => integer(ms, s.provider.processMs, 50_000)) ||
      !['deliver', 'drop', 'decline'].includes(s.provider.firstResponse) ||
      !(s.provider.lookupMs === null || integer(s.provider.lookupMs, 1, 10_000)) ||
      !exact(s.limits, ['maxVirtualMs', 'maxTasks']) ||
      !integer(s.limits.maxVirtualMs, s.deadlineMs, 100_000) ||
      !integer(s.limits.maxTasks, 1, 256)) throw new Error('Invalid checkout scenario v1')
  return snapshot(s)
}

export function checkoutScenario(id, timeoutMs, firstAckMs, firstResponse = 'deliver') {
  const processMs = Math.min(100, timeoutMs - 1)
  return validateCheckoutScenario({version: 1, id,
    order: {id: 'order-42', buyerId: 'buyer-12', seatId: 'seat-42', amountMinor: 2500},
    timeoutMs, deadlineMs: timeoutMs * 2 + 500,
    provider: {processMs, firstAckMs, retryAckMs: processMs + 20, firstResponse, lookupMs: 30},
    limits: {maxTasks: 128, maxVirtualMs: 50_000}})
}

export function checkoutCases(timeoutMs) {
  return [
    ['normal', Math.min(120, timeoutMs - 1)],
    ['before-timeout', timeoutMs - 1],
    ['tied-with-timeout', timeoutMs],
    ['after-timeout', timeoutMs + 1],
    ['delayed', timeoutMs + 450],
    ['lost', timeoutMs + 450, 'drop'],
    ['declined', Math.min(120, timeoutMs - 1), 'decline']
  ].map(([id, ack, mode]) => checkoutScenario(id, timeoutMs, ack, mode))
}
