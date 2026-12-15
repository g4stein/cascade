import {compare} from '../../lab/runner.mjs'
import {challengeFixtures} from '../../scenarios/fixtures.mjs'
import {replayEvidence, validateEvidenceEnvelope} from '../../lab/replay-core.mjs'
import {regressionSource} from '../../lab/regression.mjs'
import {validatePolicy} from '../../policies/schema.mjs'
import {runPolicyBenchmark} from '../../lab/benchmark-core.mjs'

export async function executeOperation(type, payload) {
  if (type === 'compare') {
    // Freeze the candidate data before any fresh challenge input is materialized.
    const policies = payload.policies.map(validatePolicy)
    const challenges = payload.challengeSeed === null || payload.challengeSeed === undefined ? [] :
      challengeFixtures(payload.challengeSeed, payload.challengeCount ?? 8)
    const evidence = await compare(payload.scenario, policies, challenges,
      {challengeSeed: payload.challengeSeed ?? null})
    return {evidence, regression: regressionSource(evidence)}
  }
  if (type === 'replay') {
    validateEvidenceEnvelope(payload.evidence)
    const evidence = await replayEvidence(payload.evidence)
    return {evidence, regression: regressionSource(evidence)}
  }
  if (type === 'benchmark') return {benchmark: await runPolicyBenchmark(payload.settings)}
  throw new Error(`Unknown lab operation: ${type}`)
}
