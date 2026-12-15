const safePart = value => String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')
const safePath = path => typeof path === 'string' && path.length > 0 && path.length <= 240 &&
  !path.includes('..') && !/^[\/\\]/.test(path) && /^[A-Za-z0-9._\-/\\ ]+$/.test(path)

export function evidenceFilename(evidence) {
  if (!evidence?.scenario || !Number.isSafeInteger(evidence.scenario.seed))
    throw new Error('Cannot name evidence without a validated scenario seed')
  const scenario = safePart(evidence.scenario.id) || 'experiment'
  const challengeSeed = evidence.challengeSeed === null || evidence.challengeSeed === undefined ?
    'none' : String(evidence.challengeSeed)
  const challengeCount = Array.isArray(evidence.challenges) ? evidence.challenges.length : 0
  return `cascade-evidence-${scenario}-${evidence.scenario.seed}-c${safePart(challengeSeed)}-${challengeCount}.json`
}

export function replayCommand(filename) {
  if (!safePath(filename)) throw new Error('Replay filename contains unsupported characters')
  return `node lab/replay.mjs "./${filename}"`
}
