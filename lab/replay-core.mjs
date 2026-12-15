import {ENGINE_VERSION, canonical} from '../simulation/trace.mjs'
import {compare} from './runner.mjs'
import {integer} from '../simulation/scheduler.mjs'

export function validateEvidenceEnvelope(evidence) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence))
    throw new Error('Evidence must be a JSON object')
  if (![3, 4].includes(evidence.schemaVersion))
    throw new Error(`Unsupported evidence schema ${evidence.schemaVersion}; this build reads schemas 3 and 4`)
  if (evidence.engineVersion !== ENGINE_VERSION)
    throw new Error(`Evidence engine ${evidence.engineVersion} does not match ${ENGINE_VERSION}`)
  if (evidence.challengeSeed !== null && evidence.challengeSeed !== undefined &&
      !integer(evidence.challengeSeed, 0, 0xffffffff))
    throw new Error('Invalid challenge seed in evidence')
  if (!Array.isArray(evidence.policies) || !Array.isArray(evidence.challenges))
    throw new Error('Invalid evidence envelope')
  if (evidence.policies.length > 16 || evidence.challenges.length > 32)
    throw new Error('Evidence exceeds comparison limits')
  return evidence
}

export async function replayEvidence(evidence) {
  validateEvidenceEnvelope(evidence)
  let actual = await compare(evidence.scenario, evidence.policies, evidence.challenges,
    {challengeSeed: evidence.challengeSeed ?? null, schemaVersion: evidence.schemaVersion})
  if (evidence.schemaVersion === 3 && !Object.hasOwn(evidence, 'challengeSeed')) {
    const {challengeSeed, ...legacy} = actual
    actual = Object.freeze(legacy)
  }
  if (canonical(actual) !== canonical(evidence)) throw new Error('Evidence mismatch: recomputed result differs')
  return actual
}
