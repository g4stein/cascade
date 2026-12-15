import {BENCHMARK_SETTINGS, benchmarkWorkloads} from './benchmark-core.mjs'
import {challengeFixtures, fixture} from '../scenarios/fixtures.mjs'
import {seeded} from '../scenarios/generator.mjs'
import {freeze, validateScenario} from '../scenarios/schema.mjs'

const responseFault = (type, delayMs, attempt = 1) =>
  ({type, orderId: 'O42', attempt, ...(delayMs === undefined ? {} : {delayMs})})
const restart = atMs => ({type: 'restart', orderId: 'O42', atMs})

function freshWorkloads(seed) {
  const random = seeded(seed)
  return Array.from({length: 100}, (_, i) => {
    const s = fixture('last-ticket', {seed: random(), lookupMs: random() % 1001})
    const arrival = random() % 201, processMs = 50 + random() % 201
    const confirmationMs = 350 + random() % 2801
    const duplicate = responseFault('duplicate', 1 + random() % 200)
    const reboot = restart(arrival + 50 + random() % 2151)
    const drop = responseFault('drop')
    const group = i % 8 // Stratified fault coverage; timing within each group is sampled.
    const faults = [[], [drop], [duplicate], [reboot], [drop, reboot], [duplicate, reboot],
      [responseFault('delay', 1001 + random() % 1600)], []][group]
    const ackMs = (group === 0 ? 1001 + random() % 2200 :
      group === 7 ? 350 + random() % 650 : confirmationMs) - processMs
    return {...s, id: `fresh-${i + 1}`, description: 'Post-freeze sampled checkout challenge.',
      orders: [{...s.orders[0], atMs: arrival}],
      provider: {...s.provider, processMs, ackMs, retryAckMs: 25 + random() % 276}, faults}
  })
}

function targetedWorkloads() {
  const lost = fixture('lost')
  const late = confirmationMs => fixture('last-ticket', {confirmationMs})
  const target = (id, base, changes = {}) => ({...base, ...changes, id,
    description: 'Deliberate assumption test with the original timeout and deadline.'})
  return [
    ...[0, 100, 499, 500, 501, 700].map(lookupMs => target(`lost-lookup-${lookupMs}`, lost,
      {provider: {...lost.provider, lookupMs}})),
    target('ack-before-extended-timeout', late(1999)),
    target('ack-at-extended-timeout', late(2000)),
    target('ack-after-extended-timeout', late(2001)),
    target('ack-and-lookup-tie', late(2500), {provider: {...late(2500).provider, lookupMs: 500}}),
    target('duplicate-late-ack', late(2300), {faults: [responseFault('duplicate', 75)]}),
    target('restart-during-extended-lookup', lost,
      {provider: {...lost.provider, lookupMs: 700}, faults: [...lost.faults, restart(2200)]}),
    target('lookup-unsupported', lost, {provider: {...lost.provider, lookup: false}}),
    target('initial-provider-outage', lost, {faults: [...lost.faults, {type: 'unavailable', atMs: 0, endMs: 500}]}),
    target('both-acks-lost', lost, {faults: [...lost.faults, responseFault('drop', undefined, 2)]})
  ]
}

const suite = (id, classification, primary, scenarios) => ({id, classification,
  primary: validateScenario(primary), cases: scenarios.map((scenario, index) =>
    ({caseId: `${id}/${index + 1}`, scenario: validateScenario(scenario)}))})

export function sampledChallengeSuite(primary, seed, id = 'fresh', classification = 'fresh-sampled') {
  return freeze(suite(id, classification, primary, freshWorkloads(seed)))
}

export function challengeSuites(sourceScenario, freshSeed) {
  return freeze([
    suite('historical-73', 'historical', sourceScenario, challengeFixtures(73)),
    ...BENCHMARK_SETTINGS.lookupEnvironments.map(ms => {
      const {primary, challengeSets} = benchmarkWorkloads(BENCHMARK_SETTINGS, ms)
      return suite(`historical-benchmark-${ms}`, 'historical', primary, [...challengeSets.values()].flat())
    }),
    sampledChallengeSuite(sourceScenario, freshSeed),
    suite('targeted', 'targeted', sourceScenario, targetedWorkloads())
  ])
}
