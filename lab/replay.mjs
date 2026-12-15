import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {ENGINE_VERSION, canonical} from '../simulation/trace.mjs'
import {compare} from './runner.mjs'

export async function replay(evidence) {
  if (evidence?.schemaVersion !== 2 || evidence.engineVersion !== ENGINE_VERSION ||
      !Array.isArray(evidence.policies) || !Array.isArray(evidence.challenges))
    throw new Error('Unsupported evidence version or invalid evidence envelope')
  const actual = await compare(evidence.scenario, evidence.policies, evidence.challenges)
  if (canonical(actual) !== canonical(evidence)) throw new Error('Evidence mismatch: recomputed result differs')
  return actual
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node lab/replay.mjs <evidence-file>')
    const verified = await replay(JSON.parse(await readFile(process.argv[2], 'utf8')))
    for (const c of verified.candidates) {
      console.log(`${c.policyId} ${c.verdict.status} ${c.digest}` +
        (c.challengeRuns.length ? ` (${c.challengeRuns.length} holdouts replayed)` : ''))
    }
    console.log(`Reproduced ${verified.outcome}: ${verified.leaders.join(', ') || 'none'}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
