import {exact, freeze, validateScenario} from '../scenarios/schema.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {canonical} from '../simulation/trace.mjs'
import {compare} from './runner.mjs'
import {measured, prepareRepairSource, requireRepairSource} from './repair-diagnostic.mjs'
import {validateRepairProposal} from './repair-proposal.mjs'
import {readRepairJson, reject} from './repair-json.mjs'

export const REPAIR_EVIDENCE_BYTES = 12_000_000

function primaryDelta(actual, baseline) {
  return Object.fromEntries(Object.entries(actual).filter(([key]) => key !== 'status')
    .map(([key, value]) => [key, value === null || baseline[key] === null ? null : value - baseline[key]]))
}

// Batch entries are transport text plus a locally assigned provenance label.
// Only the trusted caller may supply holdouts, never the proposal.
export async function evaluateRepairs(source, entries, {challenges = []} = {}) {
  requireRepairSource(source)
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 12)
    reject('collection', '$', 'Expected 1 to 12 proposal inputs')
  if (!Array.isArray(challenges) || challenges.length > 32)
    reject('collection', '$.challenges', 'Expected at most 32 evaluator-supplied holdouts')
  const holdouts = challenges.map(validateScenario)
  const accepted = await Promise.all(entries.map(({json, origin}) => validateRepairProposal(json, source, {origin})))
  const distinct = new Map()
  for (const entry of accepted) {
    if (!entry.referenceEquivalent) distinct.set(entry.policy.id, entry.policy)
  }
  const comparison = await compare(source.scenario, [...referencePolicies, ...distinct.values()], holdouts)
  const byId = new Map(comparison.candidates.map(candidate => [candidate.policyId, candidate]))
  const baseline = source.diagnostic.observed
  const results = accepted.map(entry => {
    // Equivalent descriptions are still preserved, but share one measured result
    // and one ranking slot (including when a reference already owns that slot).
    const comparisonPolicyId = entry.referenceEquivalent ?? entry.policy.id
    const result = byId.get(comparisonPolicyId)
    const observation = measured(result)
    return {comparisonPolicyId, primary: observation, deltaFromFailure: primaryDelta(observation, baseline),
      findings: result.verdict.violations, qualifiesOnEvaluation: result.qualifies,
      counterexample: result.counterexample ??
        result.challengeRuns.find(run => run.verdict.status !== 'pass')?.counterexample ?? null}
  })
  return freeze({schemaVersion: 1, sourcePolicy: source.policy, diagnostic: source.diagnostic,
    accepted, comparison, results})
}

// Like native evidence replay, this uses the saved experiment inputs but never
// trusts saved verdicts, rankings, and digests. Provenance is not authenticated.
export async function replayRepair(text) {
  const evidence = readRepairJson(text, REPAIR_EVIDENCE_BYTES)
  if (!exact(evidence, ['schemaVersion', 'sourcePolicy', 'diagnostic', 'accepted', 'comparison', 'results']) ||
      evidence.schemaVersion !== 1)
    reject('repair_evidence', '$', 'Expected repair evidence schema 1')
  if (!Array.isArray(evidence.accepted) || evidence.accepted.length < 1 || evidence.accepted.length > 12 ||
      !Array.isArray(evidence.comparison?.challenges) || evidence.comparison.challenges.length > 32)
    reject('repair_evidence', '$', 'Invalid repair evidence input collections')
  const source = await prepareRepairSource(evidence.comparison.scenario, evidence.sourcePolicy)
  if (canonical(evidence.diagnostic) !== canonical(source.diagnostic))
    reject('source_mismatch', '$.diagnostic', 'Diagnostic does not match the recomputed source execution')
  const entries = evidence.accepted.map((entry, i) => {
    if (!entry?.proposal || !['imported', 'manual-fixture'].includes(entry.provenance?.origin))
      reject('repair_evidence', `$.accepted[${i}]`, 'Missing proposal or supported provenance')
    return {json: canonical(entry.proposal), origin: entry.provenance.origin}
  })
  const replayed = await evaluateRepairs(source, entries, {challenges: evidence.comparison.challenges})
  if (canonical(replayed) !== canonical(evidence))
    reject('evidence_mismatch', '$', 'Repair evidence mismatch: recomputed result differs')
  return replayed
}
