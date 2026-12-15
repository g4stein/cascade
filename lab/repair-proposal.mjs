import {referencePolicies, validatePolicy} from '../policies/schema.mjs'
import {freeze, isObject} from '../scenarios/schema.mjs'
import {canonical, digest} from '../simulation/trace.mjs'
import {requireRepairSource} from './repair-diagnostic.mjs'
import {behaviorKey} from './policy-space.mjs'
import {readRepairJson, reject} from './repair-json.mjs'

export const PROPOSAL_BYTES = 8192
const POLICY_FIELDS = ['keyMode', 'timeoutMultiplier', 'recovery']
const REQUIRED = ['schemaVersion', 'diagnosticFingerprint', 'diagnosis', 'supportingEventIds',
  'policy', 'explanation', 'expectedBehavior', 'assumptions', 'tradeoffs']

function fields(value, required, path, optional = []) {
  if (!isObject(value)) reject('type', path, 'Expected a JSON object')
  if (Object.keys(value).some(key => !required.includes(key) && !optional.includes(key)))
    reject('unknown_field', path, 'Object contains an unsupported field')
  for (const key of required) if (!Object.hasOwn(value, key))
    reject('missing_field', `${path}.${key}`, 'Required field is missing')
}

function text(value, max, path) {
  if (typeof value !== 'string') reject('type', path, 'Expected text')
  if (value.length > max || !value.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(value))
    reject('text', path, `Expected nonblank single-line text, at most ${max} UTF-16 units, without control characters`)
  return value.trim()
}

function collection(value, min, max, path) {
  if (!Array.isArray(value)) reject('type', path, 'Expected an array')
  if (value.length < min || value.length > max)
    reject('collection', path, `Expected ${min} to ${max} items`)
  return value
}

export async function validateRepairProposal(json, source, {origin = 'imported'} = {}) {
  requireRepairSource(source)
  if (!['imported', 'manual-fixture'].includes(origin))
    reject('provenance', '$', 'Only imported proposals and declared manual fixtures are supported')
  const input = readRepairJson(json, PROPOSAL_BYTES)
  fields(input, REQUIRED, '$', ['modelClaim'])
  if (input.schemaVersion !== 1) reject('version', '$.schemaVersion', 'Expected proposal schema version 1')
  if (typeof input.diagnosticFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(input.diagnosticFingerprint))
    reject('fingerprint', '$.diagnosticFingerprint', 'Expected a lowercase SHA-256 digest')
  if (input.diagnosticFingerprint !== source.diagnosticFingerprint)
    reject('source_mismatch', '$.diagnosticFingerprint', 'Proposal is bound to different diagnostic evidence')

  const path = '$.supportingEventIds', available = new Set(source.diagnostic.causalEvents.map(e => e.eventId))
  const ids = collection(input.supportingEventIds, 1, 12, path)
  for (const [i, id] of ids.entries()) if (typeof id !== 'string' || !available.has(id))
    reject('event_reference', `${path}[${i}]`, 'Expected an event ID visible in the bound diagnostic')
  if (new Set(ids).size !== ids.length) reject('event_reference', path, 'Duplicate event citations are not allowed')

  fields(input.policy, POLICY_FIELDS, '$.policy')
  const {keyMode, timeoutMultiplier, recovery} = input.policy
  if (!['attempt', 'order'].includes(keyMode))
    reject('policy', '$.policy.keyMode', 'Expected attempt or order')
  if (!Number.isInteger(timeoutMultiplier) || timeoutMultiplier < 1 || timeoutMultiplier > 4)
    reject('policy', '$.policy.timeoutMultiplier', 'Expected an integer from 1 through 4')
  if (!['retry', 'lookup'].includes(recovery))
    reject('policy', '$.policy.recovery', 'Expected retry or lookup')
  if (recovery === 'lookup' && keyMode !== 'order')
    reject('policy', '$.policy.recovery', 'Lookup requires an order key')
  const behavior = {keyMode, timeoutMultiplier, recovery}
  const policy = validatePolicy({schemaVersion: 1, id: `repair-${keyMode}-${recovery}-${timeoutMultiplier}`, ...behavior})

  const normalized = {schemaVersion: 1, diagnosticFingerprint: input.diagnosticFingerprint,
    diagnosis: text(input.diagnosis, 400, '$.diagnosis'),
    supportingEventIds: ids.slice().sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    policy: behavior, explanation: text(input.explanation, 600, '$.explanation'),
    expectedBehavior: text(input.expectedBehavior, 600, '$.expectedBehavior')}
  for (const key of ['assumptions', 'tradeoffs'])
    normalized[key] = collection(input[key], 1, 4, `$.${key}`).map((s, i) => text(s, 200, `$.${key}[${i}]`))
  if (Object.hasOwn(input, 'modelClaim')) {
    if (origin !== 'imported') reject('provenance', '$.modelClaim', 'Manual fixtures cannot claim a model identity')
    fields(input.modelClaim, ['provider', 'model'], '$.modelClaim')
    normalized.modelClaim = {provider: text(input.modelClaim.provider, 100, '$.modelClaim.provider'),
      model: text(input.modelClaim.model, 100, '$.modelClaim.model')}
  }
  const proposal = freeze(JSON.parse(canonical(normalized)))
  return freeze({proposal, policy, provenance: {origin, modelIdentityVerified: false},
    fingerprints: {behavior: await digest(behavior), proposal: await digest(proposal),
      diagnostic: source.diagnosticFingerprint},
    referenceEquivalent: referencePolicies.find(ref => behaviorKey(ref) === behaviorKey(policy))?.id ?? null})
}
