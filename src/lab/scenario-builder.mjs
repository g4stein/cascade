import {fixture} from '../../scenarios/fixtures.mjs'

export const DEFAULT_CONFIG = Object.freeze({
  scenario: 'last-ticket',
  seed: 42,
  confirmationMs: 1001,
  timeoutMs: 1000,
  lost: false,
  restart: false,
  lookupMs: 0
})

const integer = (n, min, max, label) => {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${label} must be ${min}–${max}`)
  return n
}

export function defaultsForScenario(name) {
  return {
    ...DEFAULT_CONFIG,
    scenario: name,
    lost: name === 'lost',
    restart: name === 'restart',
    lookupMs: name === 'slow-lookup' ? 650 : 0
  }
}

export function buildScenario(config) {
  const seed = integer(config.seed, 0, 0xffffffff, 'Seed')
  const confirmationMs = integer(config.confirmationMs, 100, 3000, 'Confirmation delay')
  const timeoutMs = integer(config.timeoutMs, 200, 4000, 'Client timeout')
  const lookupMs = integer(config.lookupMs, 0, 3000, 'Lookup latency')
  const base = fixture(config.scenario, {seed, confirmationMs, lookupMs})
  const faults = base.faults.filter(f => f.type !== 'drop' && f.type !== 'restart')
  if (config.lost) faults.push({type: 'drop', orderId: 'O42', attempt: 1})
  if (config.restart) faults.push({type: 'restart', orderId: 'O42', atMs: 250})
  const deadlineMs = Math.min(8000, Math.max(2500, timeoutMs + lookupMs + 800))
  return {
    ...base,
    description: `${base.description} Controls: ${timeoutMs} ms timeout, ${lookupMs} ms lookup.`,
    provider: {...base.provider, lookupMs},
    client: {...base.client, timeoutMs},
    requirements: {...base.requirements, deadlineMs},
    faults,
    limits: {...base.limits, maxVirtualMs: Math.max(base.limits.maxVirtualMs, deadlineMs + 1000)}
  }
}

export function experimentLabel(scenario) {
  const id = scenario.id.replaceAll('-', ' ').replace(/\b\w/g, c => c.toUpperCase())
  return `${id} / ${scenario.seed}`
}
