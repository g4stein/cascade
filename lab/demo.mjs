import {mkdir, writeFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {performance} from 'node:perf_hooks'
import {fixture, fixtureNames, challengeFixtures} from '../scenarios/fixtures.mjs'
import {compare} from './runner.mjs'
import {regressionSource} from './regression.mjs'

try {
  const {values} = parseArgs({options: {scenario: {type: 'string'}, seed: {type: 'string'},
    compare: {type: 'boolean'}, 'holdout-seed': {type: 'string'}, regression: {type: 'boolean'},
    help: {type: 'boolean'}}})
  const seedOf = arg => {
    if (!/^\d{1,10}$/.test(arg) || Number(arg) > 0xffffffff) throw new Error('Seed must be an unsigned 32-bit integer')
    return Number(arg)
  }
  if (values.help) {
    console.log(`node lab/demo.mjs [--scenario NAME | --compare] [--seed N] [--holdout-seed N] [--regression]\nScenarios: ${fixtureNames.join(', ')}\n--compare runs every named fixture.`)
  } else {
    if (values.compare && values.scenario) throw new Error('Use either --compare or --scenario')
    const seed = seedOf(values.seed ?? '42')
    const holdoutSeed = values['holdout-seed'] === undefined ? null : seedOf(values['holdout-seed'])
    const holdouts = holdoutSeed === null ? [] : challengeFixtures(holdoutSeed)
    const out = new URL('../out/', import.meta.url)
    await mkdir(out, {recursive: true})
    for (const name of values.compare ? fixtureNames : [values.scenario ?? 'last-ticket']) {
      const scenario = fixture(name, {seed})
      const start = performance.now()
      const evidence = await compare(scenario, undefined, holdouts, {challengeSeed: holdoutSeed})
      const elapsed = performance.now() - start
      console.log(`\n${name} (seed ${seed}) — ${scenario.description}`)
      console.table(evidence.candidates.map(({policyId, verdict: v, qualifies, challengeRuns}) => {
        const m = v.metrics
        return {policy: policyId, status: v.status, complete: m.executionComplete, qualifies,
          orders: m.totalOrders, success: m.successfulOrders, rejected: m.rejectedReservations, declined: m.failedPayments,
          unresolved: m.unresolvedOrders, holdouts: `${challengeRuns.filter(h => h.verdict.status === 'pass').length}/${challengeRuns.length}`}
      }))
      console.log('Provider counts and virtual latency (ms)')
      console.table(evidence.candidates.map(({policyId, verdict: {metrics: m}}) => ({
          policy: policyId, charges: m.committedCharges, duplicate: m.duplicateCharges,
          tickets: m.confirmedTickets, calls: m.providerCalls, retries: m.retryCount,
          completion: `${m.successfulOrders}/${m.completionDenominator || 'n/a'}`,
          p50: m.virtualP50Ms, p95: m.virtualP95Ms, p99: m.virtualP99Ms, recoveryP95: m.virtualRecoveryP95Ms
      })))
      for (const c of evidence.candidates) if (c.counterexample)
        console.log(`  ${c.policyId}: ${c.counterexample.description} [${c.counterexample.finding.eventIds.join(', ')}]`)
      const suffix = holdouts.length ? `-holdout-${seedOf(values['holdout-seed'])}` : ''
      const filename = `${name}-${seed}${suffix}.json`
      await writeFile(new URL(filename, out), JSON.stringify(evidence))
      if (values.regression) {
        const regression = `${name}-${seed}${suffix}.regression.mjs`
        await writeFile(new URL(regression, out), regressionSource(evidence))
        console.log(`Regression: node --test out/${regression}`)
      }
      console.log(`${evidence.outcome}: ${evidence.leaders.join(', ') || 'none'}`)
      console.log(`Comparison compute time: ${elapsed.toFixed(2)} ms wall-clock (not virtual latency)`)
      console.log(`Evidence: out/${filename}`)
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
