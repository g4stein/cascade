import {mkdir, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {runPolicyBenchmark, BENCHMARK_SETTINGS, normalizeBenchmarkSettings} from './benchmark-core.mjs'
import {compareScore} from './runner.mjs'

export {runPolicyBenchmark, BENCHMARK_SETTINGS, normalizeBenchmarkSettings}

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
