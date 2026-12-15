import {referencePolicies} from '../../policies/schema.mjs'

export const POLICY_META = Object.freeze({
  fresh: {
    code: 'A', name: 'Fresh Key', short: 'New payment key on every attempt.',
    description: 'Retries with a new idempotency key. It cannot recognize that the provider already committed the first attempt.'
  },
  extended: {
    code: 'B', name: 'Extended Timeout', short: 'Wait twice as long before retrying.',
    description: 'Delays the retry boundary. This can avoid a duplicate for one timing, but the race remains at a later boundary.'
  },
  stable: {
    code: 'C', name: 'Stable Idempotency', short: 'Reuse the durable order key.',
    description: 'Every attempt reuses the order identity. The provider atomically returns the original charge instead of appending another.'
  },
  reconcile: {
    code: 'D', name: 'Reconciliation', short: 'Look up durable provider state.',
    description: 'Reuses the order key and checks the provider ledger after a timeout. Lookup latency is part of the simulated environment.'
  }
})

export const POLICIES = referencePolicies

export const policyMeta = id => POLICY_META[id] ?? {
  code: '?', name: id, short: 'Unknown policy', description: 'Unknown policy configuration.'
}
