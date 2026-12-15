import {exact, freeze, id, snapshot} from '../scenarios/schema.mjs'
import {integer} from '../simulation/scheduler.mjs'

export function validatePolicy(p) {
  if (!exact(p, ['schemaVersion', 'id', 'keyMode', 'timeoutMultiplier', 'recovery']) ||
      p.schemaVersion !== 1 || !id(p.id) || !['attempt', 'order'].includes(p.keyMode) ||
      !integer(p.timeoutMultiplier, 1, 4) || !['retry', 'lookup'].includes(p.recovery) ||
      (p.recovery === 'lookup' && p.keyMode !== 'order')) throw new Error('Invalid policy')
  return snapshot(p)
}

export const referencePolicies = freeze([
  {schemaVersion: 1, id: 'fresh', keyMode: 'attempt', timeoutMultiplier: 1, recovery: 'retry'},
  {schemaVersion: 1, id: 'extended', keyMode: 'attempt', timeoutMultiplier: 2, recovery: 'retry'},
  {schemaVersion: 1, id: 'stable', keyMode: 'order', timeoutMultiplier: 1, recovery: 'retry'},
  {schemaVersion: 1, id: 'reconcile', keyMode: 'order', timeoutMultiplier: 1, recovery: 'lookup'}
])

export const complexity = p => Number(p.keyMode === 'order') + Number(p.timeoutMultiplier !== 1) +
  Number(p.recovery === 'lookup')
