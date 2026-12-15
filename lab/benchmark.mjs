import {mkdir, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {fixture, challengeFixtures} from '../scenarios/fixtures.mjs'
import {enumeratePolicySpace, behaviorKey} from './policy-space.mjs'
import {runCandidate, score, compareScore} from './runner.mjs'
import {complexity} from '../policies/schema.mjs'
import {digest} from '../simulation/trace.mjs'

export const BENCHMARK_SETTINGS = Object.freeze({
  primarySeed: 42,
  confirmationMs: 1001,
  challengeSeeds: Object.freeze([73, 9123, 555, 2026, 8888]),
  challengeCount: 8,
  lookupEnvironments: Object.freeze([0, 700]),
  batchSize: 6,
  aggregateEventBudget: 3_000_000
})

const percentile = (values, p) => values.length ?
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] : null

function assertBatch(workloads, policies) {
  const events = policies.length * workloads.reduce((total, scenario) => total + scenario.limits.maxEvents, 0)
  if (events > BENCHMARK_SETTINGS.aggregateEventBudget)
    throw new Error(`Benchmark batch exceeds event budget: ${events}`)
}

function aggregate(runs, policy) {
  const completed = runs.reduce((total, run) => total + run.verdict.metrics.successfulOrders, 0)
  const eligible = runs.reduce((total, run) => total + run.verdict.metrics.completionDenominator, 0)
  const calls = runs.reduce((total, run) => total + run.verdict.metrics.providerCalls, 0)
  const latencies = []
  for (const run of runs) {
    const arrivals = new Map(run.execution.scenario.orders.map(order => [order.id, order.atMs]))
    for (const event of run.execution.events) if (event.type === 'TicketIssued')
      latencies.push(event.virtualMs - arrivals.get(event.orderId))
  }
  return {completed, eligible, providerCalls: calls,
    callsPerCompleted: completed ? calls / completed : null,
    completionRate: eligible ? completed / eligible : null,
    virtualP50Ms: percentile(latencies, .5), virtualP95Ms: percentile(latencies, .95),
    virtualP99Ms: percentile(latencies, .99), worstCompletedMs: latencies.length ? Math.max(...latencies) : null}
}

async function runBatches(workloads, policies) {
  assertBatch(workloads, policies)
  const results = []
  for (const policy of policies) {
    const runs = []
    for (const scenario of workloads) runs.push(await runCandidate(scenario, policy))
    results.push({policy, runs})
  }
  return results
}

export async function runPolicyBenchmark(settings = BENCHMARK_SETTINGS) {
  const policies = enumeratePolicySpace()
  const output = []
  for (const lookupMs of settings.lookupEnvironments) {
    const primary = fixture('last-ticket', {seed: settings.primarySeed,
      confirmationMs: settings.confirmationMs, lookupMs})
    const challengeSets = new Map(settings.challengeSeeds.map(seed => [seed,
      challengeFixtures(seed, settings.challengeCount)
        .map(scenario => ({...scenario, provider: {...scenario.provider, lookupMs}}))]))
    const challenges = [...challengeSets.values()].flat()
    const batches = []
    for (let i = 0; i < policies.length; i += settings.batchSize) batches.push(policies.slice(i, i + settings.batchSize))

    const primaryResults = new Map()
    for (const batch of batches) {
      const results = await runBatches([primary], batch)
      for (const result of results) primaryResults.set(result.policy.id, result.runs[0])
    }
    const challengeResults = new Map(policies.map(policy => [policy.id, []]))
    for (const seedWorkloads of challengeSets.values()) {
      for (const batch of batches) {
        const results = await runBatches(seedWorkloads, batch)
        for (const result of results) challengeResults.get(result.policy.id).push(...result.runs)
      }
    }
    const candidates = []
    for (const policy of policies) {
      const primaryRun = primaryResults.get(policy.id)
      const challengeRuns = challengeResults.get(policy.id)
      const runs = [primaryRun, ...challengeRuns]
      const challengePass = challengeRuns.filter(run => run.verdict.status === 'pass').length
      const failures = [...new Set(runs.flatMap(run => run.verdict.violations.map(v => v.check)))]
      const scoreValue = score(runs, policy)
      candidates.push({policy, behavior: behaviorKey(policy), complexity: complexity(policy),
        primaryStatus: primaryRun.verdict.status, qualified: primaryRun.verdict.status === 'pass' &&
          challengePass === challengeRuns.length, challengePass, challengeCount: challengeRuns.length,
        failedInvariantCount: runs.reduce((total, run) => total + run.verdict.violations.length, 0),
        failures, ...aggregate(runs, policy), score: scoreValue,
        fingerprint: await digest({primary: {digest: primaryRun.digest, taskDigest: primaryRun.taskDigest},
          challenges: challengeRuns.map(run => ({digest: run.digest, taskDigest: run.taskDigest}))}),
        digests: runs.map(run => run.digest), taskDigests: runs.map(run => run.taskDigest)})
    }
    const qualified = candidates.filter(candidate => candidate.qualified)
      .sort((a, b) => compareScore(a.score, b.score))
    let rank = 0
    const ranking = qualified.map((candidate, index) => {
      if (index === 0 || compareScore(candidate.score, qualified[index - 1].score) !== 0) rank = index + 1
      return {policyId: candidate.policy.id, rank, score: candidate.score}
    })
    output.push({lookupMs, primary, challenges, candidates, ranking,
      leaders: ranking.filter(row => row.rank === 1).map(row => row.policyId)})
  }
  return Object.freeze({schemaVersion: 1, settings, environments: output})
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await runPolicyBenchmark()
  const out = new URL('../out/', import.meta.url)
  await mkdir(out, {recursive: true})
  await writeFile(new URL('policy-benchmark.json', out), JSON.stringify(result, null, 2))
  for (const environment of result.environments) {
    console.log(`\nLookup latency ${environment.lookupMs} ms`)
    console.table([...environment.candidates].sort((a, b) => {
      if (a.qualified !== b.qualified) return a.qualified ? -1 : 1
      return compareScore(a.score, b.score)
    }).map(candidate => ({policy: candidate.behavior, ref: candidate.policy.id,
      qualified: candidate.qualified, primary: candidate.primaryStatus,
      challenges: `${candidate.challengePass}/${candidate.challengeCount}`,
      completed: `${candidate.completed}/${candidate.eligible}`,
      calls: candidate.callsPerCompleted?.toFixed(2) ?? '—', p50: candidate.virtualP50Ms,
      p95: candidate.virtualP95Ms, p99: candidate.virtualP99Ms, worst: candidate.worstCompletedMs,
      complexity: candidate.complexity, failed: candidate.failedInvariantCount})))
    console.log(`Leaders: ${environment.leaders.join(', ') || 'NO_ACCEPTABLE_REPAIR'}`)
  }
  console.log('Benchmark artifact: out/policy-benchmark.json')
}
