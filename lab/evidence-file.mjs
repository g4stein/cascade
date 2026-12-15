import {digest} from '../simulation/trace.mjs'

const safePart = value => String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')
const safePath = path => typeof path === 'string' && path.length > 0 && path.length <= 240 &&
  !path.includes('..') && !/^[\/\\]/.test(path) && /^[A-Za-z0-9._\-/\\ ]+$/.test(path)

const behaviorScenario = scenario => {
  if (!scenario || typeof scenario !== 'object') return scenario
  const {description, ...behavior} = scenario
  return behavior
}

export async function experimentFingerprint(evidence) {
  if (!evidence?.scenario || !Array.isArray(evidence.policies) || !Array.isArray(evidence.challenges))
    throw new Error('Cannot fingerprint an invalid experiment')
  return digest({
    evidenceSchemaVersion: evidence.schemaVersion ?? null,
    engineVersion: evidence.engineVersion,
    scenario: behaviorScenario(evidence.scenario),
    policies: evidence.policies,
    challengeSeed: evidence.challengeSeed ?? null,
    challenges: evidence.challenges.map(behaviorScenario)
  })
}

export function evidenceFilename(evidence, fingerprint) {
  if (!evidence?.scenario || !Number.isSafeInteger(evidence.scenario.seed))
    throw new Error('Cannot name evidence without a validated scenario seed')
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('A full experiment fingerprint is required')
  const scenario = safePart(evidence.scenario.id) || 'experiment'
  return `cascade-evidence-${scenario}-${evidence.scenario.seed}-${fingerprint.slice(0, 12)}.json`
}

export function replayCommand(filename) {
  if (!safePath(filename)) throw new Error('Replay filename contains unsupported characters')
  return `node lab/replay.mjs "./${filename}"`
}

export async function experimentIdentity(evidence) {
  const fingerprint = await experimentFingerprint(evidence)
  const filename = evidenceFilename(evidence, fingerprint)
  return Object.freeze({fingerprint, filename, command: replayCommand(filename)})
}
