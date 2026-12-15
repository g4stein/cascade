import {snapshot} from '../scenarios/schema.mjs'

export const ENGINE_VERSION = '2.1.0'

// Sorted object keys; preserve array order. Only JSON data is accepted by the evidence contract.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export async function digest(data) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(data)))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

// Per-trace identity covers behavioral inputs and events, not presentation-only
// evidence metadata or the separately verified scheduler ledger.
export const executionIdentity = execution => ({engineVersion: execution.engineVersion,
  scenario: execution.scenario, policy: execution.policy, events: execution.events})

export const executionDigest = execution => digest(executionIdentity(execution))
export const schedulerDigest = execution => digest(execution.taskLedger ?? [])

export function recorder(runId) {
  const events = []
  return {
    get length() { return events.length },
    record(task, type, order, parentEventId = null, payload = {}, attemptId = null, chargeId = null) {
      const sequence = events.length
      const event = snapshot({schemaVersion: 1, runId, eventId: `E${sequence}`, sequence,
        virtualMs: task.virtualMs, priority: task.priority, insertion: task.insertion, type,
        entityId: order?.buyerId ?? runId, orderId: order?.id ?? null, attemptId,
        chargeId, seatId: order?.seatId ?? null, parentEventId, payload})
      events.push(event)
      return event.eventId
    },
    finish() { return Object.freeze(events.slice()) }
  }
}
