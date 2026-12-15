import {simulate} from '../simulation/kernel.mjs'
import {executionDigest} from '../simulation/trace.mjs'
import {verify} from '../verifier/verdict.mjs'

export async function counterexample(run, verdict, reductionBudget = 6) {
  if (verdict.status === 'pass') return null
  const eventIndex = new Map(run.events.map(e => [e.eventId, e.sequence]))
  // The last cited event is when a multi-event violation becomes demonstrable.
  const observed = v => v.eventIds.reduce((n, id) => Math.max(n, eventIndex.get(id) ?? -1), -1)
  const finding = verdict.violations.slice().sort((a, b) =>
    (observed(a) < 0 ? Infinity : observed(a)) - (observed(b) < 0 ? Infinity : observed(b)))[0]
  if (!finding) return null
  const target = finding.orderId
  const related = run.events.filter(e => (target && e.orderId === target) || finding.eventIds.includes(e.eventId))
  const causal = new Set()
  for (const id of finding.eventIds) {
    let e = run.events[eventIndex.get(id)]
    while (e && !causal.has(e.eventId)) {
      causal.add(e.eventId)
      e = run.events[eventIndex.get(e.parentEventId)]
    }
  }
  let reduced = run, trials = 0
  if (target && run.scenario.orders.length > 1) {
    const subset = orders => {
      const ids = new Set(orders.map(o => o.id))
      const scenario = {...run.scenario, orders, buyerCount: orders.length,
        faults: run.scenario.faults.filter(f => !f.orderId || ids.has(f.orderId))}
      trials++
      const candidate = simulate(scenario, run.policy)
      return verify(scenario, candidate).violations.some(v => v.check === finding.check && v.orderId === target) ?
        candidate : null
    }
    if (reductionBudget > 0) reduced = subset(run.scenario.orders.filter(o => o.id === target)) ?? run
    while (reduced.scenario.orders.length > 2 && trials < reductionBudget) {
      const all = reduced.scenario.orders, others = all.filter(o => o.id !== target)
      const remove = new Set(others.slice(0, Math.ceil(others.length / 2)).map(o => o.id))
      const smaller = subset(all.filter(o => !remove.has(o.id)))
      if (smaller) { reduced = smaller; continue }
      if (trials >= reductionBudget) break
      const keep = subset(all.filter(o => o.id === target || remove.has(o.id)))
      if (!keep) break
      reduced = keep
    }
  }
  return {finding, description: `${finding.check}${target ? ` for ${target}` : ''}: ${finding.explanation}`,
    relatedEventIds: related.map(e => e.eventId),
    causalChain: [...causal].sort((a, b) => eventIndex.get(a) - eventIndex.get(b)),
    reduction: {trials, originalOrders: run.scenario.orders.length, replayOrders: reduced.scenario.orders.length},
    replay: {scenario: reduced.scenario, policy: reduced.policy, digest: await executionDigest(reduced)}}
}
