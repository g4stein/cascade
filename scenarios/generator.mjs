import {integer} from '../simulation/scheduler.mjs'

export function seeded(seed) {
  if (!integer(seed, 0, 0xffffffff)) throw new Error('Invalid seed')
  let state = seed >>> 0
  // A counter with a 32-bit integer mixer; separate streams for separate inputs.
  return () => {
    state = (state + 0x9e3779b9) >>> 0
    let x = state
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad)
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97)
    return (x ^ (x >>> 15)) >>> 0
  }
}

export function saleWorkload(seed) {
  const arrivals = seeded(seed), preferences = seeded((seed ^ 0x7e5335a1) >>> 0)
  const seats = Array.from({length: 100}, (_, i) => `S${i + 1}`)
  const orders = Array.from({length: 1000}, (_, i) => ({
    id: `O${i + 1}`, buyerId: `B${i + 1}`, atMs: arrivals() % 501,
    // Each seat is requested at least once; the other buyers contend for it.
    seatId: seats[i < seats.length ? i : preferences() % seats.length], amountMinor: 2500
  })).sort((a, b) => a.atMs - b.atMs)
  return {seats, orders}
}
