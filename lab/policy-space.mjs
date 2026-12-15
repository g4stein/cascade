import {validatePolicy} from '../policies/schema.mjs'

export const behaviorKey = policy => `${policy.keyMode}/${policy.recovery}/${policy.timeoutMultiplier}`

export function enumeratePolicySpace() {
  const policies = []
  for (const keyMode of ['attempt', 'order']) {
    for (let timeoutMultiplier = 1; timeoutMultiplier <= 4; timeoutMultiplier++) {
      policies.push(validatePolicy({schemaVersion: 1, id: `${keyMode}-retry-${timeoutMultiplier}`,
        keyMode, timeoutMultiplier, recovery: 'retry'}))
      if (keyMode === 'order') policies.push(validatePolicy({schemaVersion: 1,
        id: `order-lookup-${timeoutMultiplier}`, keyMode, timeoutMultiplier, recovery: 'lookup'}))
    }
  }
  const keys = new Set(policies.map(behaviorKey))
  if (keys.size !== policies.length) throw new Error('Policy enumeration contains duplicate behavior')
  return Object.freeze(policies)
}
