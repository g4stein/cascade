import {ms, validateScenario} from './schema.mjs'
import {saleWorkload, seeded} from './generator.mjs'

const descriptions = {
  'last-ticket': 'One seat, one buyer, a commit before timeout and a late acknowledgment.',
  healthy: 'A provider acknowledgment arrives before timeout.',
  delayed: 'The first request experiences extra acknowledgment delay.',
  lost: 'The provider commits; the first acknowledgment is dropped.',
  duplicate: 'The first acknowledgment is delivered twice.',
  unavailable: 'The first provider request falls into a temporary outage.',
  restart: 'Checkout loses its in-flight callback and timer after provider commit.',
  decline: 'The provider permanently declines the payment.',
  contention: 'Two orders request the same seat at the same time.',
  'slow-lookup': 'Reconciliation waits on a slow provider lookup after timeout.',
  'flash-sale': 'One thousand buyers request one hundred seats; arrivals and preferences are seeded.'
}
export const fixtureNames = Object.freeze(Object.keys(descriptions))

export function fixture(name = 'last-ticket', {seed = 42, confirmationMs, lookupMs} = {}) {
  if (!Object.hasOwn(descriptions, name)) throw new Error(`Unknown scenario: ${name}`)
  confirmationMs ??= name === 'slow-lookup' ? 2000 : 1500
  if (!ms(confirmationMs) || confirmationMs < 100) throw new Error('Invalid first confirmation time')
  if (lookupMs !== undefined && !ms(lookupMs)) throw new Error('Invalid lookup latency')
  const order = {id: 'O42', buyerId: '042', seatId: 'B12', atMs: 0, amountMinor: 2500}
  const {seats, orders} = name === 'flash-sale' ? saleWorkload(seed) :
    {seats: ['B12'], orders: name === 'contention' ? [order, {...order, id: 'O43', buyerId: '043'}] : [order]}
  const ackMs = ['last-ticket', 'slow-lookup'].includes(name) ? confirmationMs - 100 : 200
  const faults = {
    delayed: [{type: 'delay', orderId: order.id, attempt: 1, delayMs: 1950}],
    lost: [{type: 'drop', orderId: order.id, attempt: 1}],
    duplicate: [{type: 'duplicate', orderId: order.id, attempt: 1, delayMs: 25}],
    unavailable: [{type: 'unavailable', atMs: 0, endMs: 800}],
    restart: [{type: 'restart', orderId: order.id, atMs: 250}],
    decline: [{type: 'decline', orderId: order.id}]
  }
  return validateScenario({
    schemaVersion: 2, id: name, description: descriptions[name], seed, timeUnit: 'ms',
    buyerCount: orders.length, seatCount: seats.length, seats, orders,
    provider: {processMs: 100, ackMs, retryAckMs: 100, atomicKeys: true, lookup: true,
      lookupMs: lookupMs ?? (name === 'slow-lookup' ? 650 : 0)},
    client: {timeoutMs: 1000, retryBudget: 1}, requirements: {deadlineMs: 2500,
      requireAck: ['healthy', 'duplicate', 'contention', 'flash-sale'].includes(name)},
    faults: faults[name] ?? [], limits: {maxVirtualMs: 15_000, maxEvents: 40_000}
  })
}

// Materialize environmental choices before any candidate executes. Keep these seeds
// out of candidate input when using this generator as a holdout evaluator.
export function challengeFixtures(seed, count = 8) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 32) throw new Error('Invalid challenge count')
  const random = seeded(seed)
  return Object.freeze(Array.from({length: count}, (_, i) => {
    const s = fixture('last-ticket', {seed: random(), confirmationMs: 100 + random() % 2201})
    const fault = random() % 4
    return validateScenario({...s, id: `challenge-${i + 1}`,
      description: 'Generated holdout checkout with independently selected response timing and fault.',
      faults: [[], [{type: 'drop', orderId: 'O42', attempt: 1}],
        [{type: 'duplicate', orderId: 'O42', attempt: 1, delayMs: 5 + random() % 200}],
        [{type: 'restart', orderId: 'O42', atMs: 150 + random() % 350}]][fault]})
  }))
}
