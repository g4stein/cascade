import {escapeHtml, fmtCallsPerOrder, fmtMs, fmtNumber, fmtPercent, plural} from '../ui/format.mjs'
import {paretoFrontier, rankByObjective, explainRecommendation, explainParetoPair,
  OBJECTIVES, candidateEligibility, candidateDifference} from '../../lab/decision.mjs'

const idOf = candidate => candidate.policyId ?? candidate.policy.id
const shortName = candidate => candidate.behavior ?? candidate.policy.id

function dominantBy(candidate, frontier) {
  return frontier.find(other => other !== candidate &&
    other.virtualP95Ms <= candidate.virtualP95Ms &&
    other.callsPerCompleted <= candidate.callsPerCompleted &&
    (other.virtualP95Ms < candidate.virtualP95Ms || other.callsPerCompleted < candidate.callsPerCompleted))
}

function chart(environment, pareto, selectedId, zoom) {
  const qualifying = pareto.qualifying
  if (!qualifying.length) return `<div class="frontier-empty"><strong>No qualifying configurations</strong>
    <p>All candidates failed a mandatory safety, completion or protocol requirement.</p></div>`
  const visibleGroups = pareto.groups.filter(group => zoom === 'all' || group.frontier)
  const xs = qualifying.map(candidate => candidate.virtualP95Ms)
  const ys = qualifying.map(candidate => candidate.callsPerCompleted)
  let minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  if (minX === maxX) { minX = Math.max(0, minX - 10); maxX += 10 }
  if (minY === maxY) { minY = Math.max(0, minY - .1); maxY += .1 }
  const xPad = (maxX - minX) * .08, yPad = (maxY - minY) * .12
  minX = Math.max(0, minX - xPad); maxX += xPad; minY = Math.max(0, minY - yPad); maxY += yPad
  const width = 980, height = 480, left = 72, right = 24, top = 30, bottom = 62
  const plotW = width - left - right, plotH = height - top - bottom
  const x = value => left + ((value - minX) / (maxX - minX)) * plotW
  const y = value => top + ((maxY - value) / (maxY - minY)) * plotH
  const xTicks = Array.from({length: 5}, (_, index) => minX + (maxX - minX) * index / 4)
  const yTicks = Array.from({length: 5}, (_, index) => minY + (maxY - minY) * index / 4)
  return `<svg viewBox="0 0 ${width} ${height}" class="frontier-chart" role="img"
    aria-label="Pareto frontier of virtual p95 latency versus provider calls per completed order">
    <defs><pattern id="frontier-grid" width="28" height="28" patternUnits="userSpaceOnUse">
      <path d="M28 0H0V28" fill="none" stroke="#344448" stroke-opacity=".32" stroke-width=".7"></path>
    </pattern>
    <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M0 0L8 4L0 8z" fill="#f3a66c"></path></marker></defs>
    <rect width="${width}" height="${height}" class="chart-ink"></rect>
    <rect x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="url(#frontier-grid)"></rect>
    ${xTicks.map((tick, index) => `<g><line x1="${x(tick)}" y1="${top}" x2="${x(tick)}" y2="${top + plotH}" class="chart-grid"></line>
      <text x="${x(tick)}" y="${height - 34}" text-anchor="middle" class="chart-tick">${fmtNumber(Math.round(tick))}</text></g>`).join('')}
    ${yTicks.map(tick => `<g><line x1="${left}" y1="${y(tick)}" x2="${left + plotW}" y2="${y(tick)}" class="chart-grid"></line>
      <text x="${left - 12}" y="${y(tick) + 3}" text-anchor="end" class="chart-tick">${tick.toFixed(1)}</text></g>`).join('')}
    <text x="${left + plotW / 2}" y="${height - 7}" text-anchor="middle" class="chart-axis">VIRTUAL P95 CHECKOUT LATENCY · MILLISECONDS · LOWER IS BETTER ←</text>
    <text x="18" y="${top + plotH / 2}" text-anchor="middle" transform="rotate(-90 18 ${top + plotH / 2})" class="chart-axis">PROVIDER CALLS / COMPLETED ORDER · LOWER IS BETTER ↓</text>
    <g class="chart-direction"><path d="M${left + 14} ${top + 18}h42" marker-end="url(#arrow)"></path><text x="${left + 62}" y="${top + 21}">BETTER</text></g>
    ${visibleGroups.map(group => {
      const selected = group.candidates.some(candidate => idOf(candidate) === selectedId)
      const names = group.candidates.map(candidate => shortName(candidate)).join(', ')
      const target = group.candidates.find(candidate => idOf(candidate) === selectedId) ?? group.candidates[0]
      return `<g class="frontier-point ${group.frontier ? 'frontier' : 'dominated'} ${selected ? 'selected' : ''}"
        transform="translate(${x(group.virtualP95Ms)} ${y(group.callsPerCompleted)})"
        data-action="select-frontier-candidate" data-policy="${escapeHtml(idOf(target))}" tabindex="0"
        aria-label="${escapeHtml(`${names}; virtual p95 ${fmtMs(group.virtualP95Ms)}; ${fmtCallsPerOrder(group.callsPerCompleted)} calls per completed order`)}">
        <title>${escapeHtml(`${names}\nVirtual p95: ${fmtMs(group.virtualP95Ms)}\nCalls/completed: ${fmtCallsPerOrder(group.callsPerCompleted)}`)}</title>
        <circle r="18" class="point-hit"></circle>
        ${group.frontier ? '<circle r="11" class="point-ring"></circle>' : ''}
        <circle r="${selected ? 8 : group.frontier ? 6 : 4}" class="point-core"></circle>
        ${group.candidates.length > 1 ? `<text x="11" y="-8" class="point-count">${group.candidates.length}</text>` : ''}
        ${group.frontier || selected ? `<text x="12" y="16" class="point-label">${escapeHtml(shortName(target))}</text>` : ''}
      </g>`
    }).join('')}
  </svg>`
}

function candidateTable(pareto, selectedId, decision) {
  const rank = new Map(decision.ranking.map(row => [idOf(row.candidate), row.rank]))
  return `<details class="frontier-table"><summary>Accessible candidate table <span>${pareto.qualifying.length} qualified · ${pareto.ineligible.length} ineligible</span></summary>
    <div class="table-scroll"><table>
      <thead><tr><th>Candidate</th><th>Objective rank</th><th>Pareto</th><th>Challenges</th><th>Calls/order</th><th>Virtual p95</th><th>p99</th><th>Complexity</th></tr></thead>
      <tbody>${[...pareto.qualifying, ...pareto.ineligible.map(row => row.candidate)].map(candidate => {
        const eligible = candidateEligibility(candidate).eligible
        return `<tr class="${idOf(candidate) === selectedId ? 'selected' : ''}">
          <td><button data-action="select-frontier-candidate" data-policy="${escapeHtml(idOf(candidate))}">${escapeHtml(shortName(candidate))}</button></td>
          <td>${rank.get(idOf(candidate)) ?? '—'}</td><td>${!eligible ? 'Ineligible' : pareto.frontier.includes(candidate) ? 'Frontier' : 'Dominated'}</td>
          <td>${candidate.challengePass}/${candidate.challengeCount}</td><td>${fmtCallsPerOrder(candidate.callsPerCompleted)}</td>
          <td>${fmtMs(candidate.virtualP95Ms)}</td><td>${fmtMs(candidate.virtualP99Ms)}</td><td>${candidate.complexity}</td>
        </tr>`
      }).join('')}</tbody>
    </table></div>
  </details>`
}

function inspector(candidate, pareto, decision) {
  if (!candidate) return `<aside class="frontier-inspector"><div class="panel-heading"><span>CANDIDATE INSPECTOR</span></div>
    <div class="inspector-empty"><h3>No qualifying candidate</h3><p>Select a candidate from the accessible table or change the objective.</p></div></aside>`
  const eligibility = candidateEligibility(candidate)
  const dominator = dominantBy(candidate, pareto.frontier)
  const isRecommended = decision.leaders.includes(idOf(candidate))
  const explanation = eligibility.eligible ? explainRecommendation(candidate, pareto.qualifying,
    decision.profile, {latencyBudget: decision.latencyBudget}) : eligibility.reason
  return `<aside class="frontier-inspector">
    <div class="panel-heading"><span>CANDIDATE INSPECTOR</span><small>${escapeHtml(shortName(candidate))}</small></div>
    <div class="frontier-candidate-title"><span class="policy-code">${candidate.policy.keyMode === 'order' ? 'O' : 'A'}</span>
      <div><h3>${escapeHtml(shortName(candidate))}</h3><p>${escapeHtml(candidate.policy.keyMode)} key · ${candidate.policy.recovery} recovery · ${candidate.policy.timeoutMultiplier}× timeout</p></div>
      <span class="frontier-state ${eligibility.eligible ? 'eligible' : 'ineligible'}">${eligibility.eligible ? 'QUALIFIED' : 'INELIGIBLE'}</span></div>
    <p class="selection-state">Selected candidate${isRecommended ? ' · Recommended under active profile' : ''}</p>
    <p class="recommendation-text">${escapeHtml(explanation)}</p>
    <dl class="frontier-facts">
      <div><dt>Challenges</dt><dd>${candidate.challengePass}/${candidate.challengeCount}</dd></div>
      <div><dt>Completed</dt><dd>${candidate.completed}/${candidate.eligible}</dd></div>
      <div><dt>Completion</dt><dd>${fmtPercent(candidate.completionRate)}</dd></div>
      <div><dt>Calls/order</dt><dd>${fmtCallsPerOrder(candidate.callsPerCompleted)}</dd></div>
      <div><dt>Virtual p50</dt><dd>${fmtMs(candidate.virtualP50Ms)}</dd></div>
      <div><dt>Virtual p95</dt><dd>${fmtMs(candidate.virtualP95Ms)}</dd></div>
      <div><dt>Virtual p99</dt><dd>${fmtMs(candidate.virtualP99Ms)}</dd></div>
      <div><dt>Worst completed</dt><dd>${fmtMs(candidate.worstCompletedMs)}</dd></div>
      <div><dt>Complexity</dt><dd>${candidate.complexity}</dd></div>
    </dl>
    ${dominator ? `<div class="dominance-note"><span>DOMINANCE</span><p>${escapeHtml(explainParetoPair(dominator, candidate))}</p></div>` :
      eligibility.eligible ? '<div class="dominance-note frontier-note"><span>DISCRETE PARETO FRONTIER</span><p>No qualifying candidate is better on both selected dimensions. This point is non-dominated; no interpolated intermediate policy is implied.</p></div>' : ''}
    ${candidate.failures?.length ? `<div class="frontier-failures"><span>FAILED INVARIANTS</span>${candidate.failures.map(failure => `<code>${escapeHtml(failure)}</code>`).join('')}</div>` : ''}
    <details><summary>Declarative policy</summary><pre>${escapeHtml(JSON.stringify(candidate.policy, null, 2))}</pre></details>
    <div class="fingerprint-line"><span>EXECUTION FINGERPRINT</span><code>${escapeHtml(candidate.fingerprint)}</code></div>
  </aside>`
}

export function renderFrontier({benchmark, previous, lookupMs, customLookup, loading, error, objective,
  latencyBudget, selectedPolicy, zoom}) {
  const environment = benchmark?.environments.find(item => item.lookupMs === lookupMs)
  if (!environment) return `<section class="frontier-view view-enter"><div class="view-heading">
    <div><span class="eyebrow">05 / CONVENTIONAL DECISION FRONTIER</span><h1>Measure the trade space.</h1>
    <p>Evaluating all twelve bounded behavioral configurations against identical primary and challenge workloads.</p></div></div>
    <div class="frontier-loading ${error ? 'error' : ''}"><span>${error ? 'BENCHMARK ERROR' : 'RUNNING CONVENTIONAL BENCHMARK'}</span>
      <strong>${escapeHtml(error ?? `${lookupMs} ms lookup latency`)}</strong><p>${error ? 'Retry the benchmark or inspect the evidence workspace.' : 'The worker is executing real simulations and verifier checks. Interface state remains responsive.'}</p>
      ${error ? '<button class="secondary-action" data-action="frontier-retry">RETRY BENCHMARK</button>' : ''}</div></section>`
  const pareto = paretoFrontier(environment.candidates)
  const decision = rankByObjective(environment.candidates, objective, {latencyBudget})
  const selected = environment.candidates.find(candidate => idOf(candidate) === selectedPolicy) ??
    decision.leaders.map(id => environment.candidates.find(candidate => idOf(candidate) === id))[0] ??
    pareto.frontier[0] ?? environment.candidates[0]
  const previousEnvironment = previous?.environments.find(item => item.lookupMs !== lookupMs)
  const directComparison = pareto.frontier.length === 2 ? (() => {
    const [first, second] = [...pareto.frontier].sort((a, b) => a.virtualP95Ms - b.virtualP95Ms)
    const difference = candidateDifference(second, first)
    return `<div class="direct-comparison"><span>DIRECT COMPARISON</span>
      <p>${escapeHtml(second.behavior)} uses ${fmtCallsPerOrder(Math.abs(difference.calls))} fewer provider calls per completed order than ${escapeHtml(first.behavior)}, with ${fmtMs(difference.p95)} additional virtual p95.</p></div>`
  })() : ''
  return `<section class="frontier-view view-enter">
    <div class="view-heading frontier-heading">
      <div><span class="eyebrow">05 / CONVENTIONAL DECISION FRONTIER</span><h1>Measure the trade space.</h1>
        <p>Full benchmark evidence · ${environment.challenges.length} materialized challenges · ${environment.candidates.length} bounded configurations. Not mixed with the current incident or challenge tournament.</p></div>
      <div class="frontier-source"><span>EVIDENCE SOURCE</span><strong>FULL CONVENTIONAL BENCHMARK</strong><small>Primary seed ${benchmark.settings.primarySeed} · confirmation ${fmtMs(benchmark.settings.confirmationMs)} · lookup ${fmtMs(lookupMs)}</small></div>
    </div>
    <div class="frontier-controls">
      <div class="lookup-control"><span>PROVIDER LOOKUP LATENCY</span><div class="segmented">
        ${[0, 700].map(value => `<button data-action="frontier-lookup" data-ms="${value}" class="${lookupMs === value ? 'active' : ''}">${value} ms</button>`).join('')}
        <label class="custom-lookup"><input id="frontier-custom-lookup" type="number" min="0" max="3000" value="${customLookup}"><button data-action="frontier-custom-lookup">APPLY</button></label>
      </div><small>Changing this environment re-runs the actual benchmark and can change qualification.</small></div>
      <div class="objective-control"><span>DECISION OBJECTIVE</span><div class="objective-tabs">
        ${Object.values(OBJECTIVES).map(item => `<button data-action="frontier-objective" data-objective="${item.id}" class="${objective === item.id ? 'active' : ''}">${item.label}</button>`).join('')}
      </div>${objective === 'budget' ? `<label class="budget-control">MAX VIRTUAL P95 <input id="frontier-budget" type="number" min="0" max="60000" step="1" value="${latencyBudget}"> ms</label>` : ''}</div>
      <div class="frontier-actions"><button class="secondary-action" data-action="download-frontier">DOWNLOAD BENCHMARK JSON</button>
        <button class="secondary-action" data-action="frontier-zoom" data-zoom="${zoom === 'all' ? 'frontier' : 'all'}">${zoom === 'all' ? 'FRONTIER ONLY' : 'SHOW ALL QUALIFIED'}</button></div>
    </div>
    ${loading ? '<div class="frontier-running"><span></span>RE-EVALUATING MEASURED ENVIRONMENT</div>' : ''}
    ${previousEnvironment ? `<div class="frontier-change"><span>BEFORE / AFTER</span>
      <p>${previousEnvironment.lookupMs} ms lookup: ${escapeHtml(previousEnvironment.leaders.join(' / ') || 'no leader')} → ${lookupMs} ms lookup: ${escapeHtml(environment.leaders.join(' / ') || 'no leader')}.</p>
      <small>Same policy identities and materialized challenge workloads; only lookup latency changed.</small></div>` : ''}
    <div class="frontier-layout">
      <div class="frontier-main">
        ${directComparison}
        <div class="frontier-chart-panel">${chart(environment, pareto, idOf(selected), zoom)}
          <div class="chart-legend"><span class="legend-frontier">Frontier</span><span class="legend-dominated">Dominated</span><span class="legend-selected">Selected</span><span class="legend-group">Number = equivalent candidates</span></div>
        </div>
        ${candidateTable(pareto, idOf(selected), decision)}
      </div>
      ${inspector(selected, pareto, decision)}
    </div>
    <div class="frontier-bottom">
      <section class="decision-panel"><div class="panel-heading"><span>OBJECTIVE RESULT</span><small>${escapeHtml(OBJECTIVES[objective].label)}</small></div>
        <strong class="decision-outcome ${decision.outcome.toLowerCase()}">${escapeHtml(decision.outcome.replaceAll('_', ' '))}</strong>
        ${decision.ranking.length ? `<ol>${decision.ranking.map(row => `<li class="rank-${row.rank}"><span>${row.rank}</span><button data-action="select-frontier-candidate" data-policy="${escapeHtml(idOf(row.candidate))}">${escapeHtml(shortName(row.candidate))}</button><small>${fmtCallsPerOrder(row.candidate.callsPerCompleted)} calls · ${fmtMs(row.candidate.virtualP95Ms)} p95</small></li>`).join('')}</ol>` :
          `<p>${decision.outcome === 'LATENCY_BUDGET_UNMET' ? `No qualified candidate meets the ${fmtMs(latencyBudget)} virtual p95 budget.` : 'No candidate passed every mandatory requirement.'}</p>`}
      </section>
      <section class="ineligible-panel"><div class="panel-heading"><span>INELIGIBLE / EXCLUDED</span><small>${pareto.ineligible.length + decision.excluded.filter(row => !pareto.ineligible.some(item => item.candidate === row.candidate)).length}</small></div>
        ${pareto.ineligible.length || decision.excluded.length ? [...pareto.ineligible, ...decision.excluded.filter(row => !pareto.ineligible.some(item => item.candidate === row.candidate))].map(row => `<div><button data-action="select-frontier-candidate" data-policy="${escapeHtml(idOf(row.candidate))}">${escapeHtml(shortName(row.candidate))}</button><span>${escapeHtml(row.reason)}</span></div>`).join('') : '<div class="clear">All candidates are eligible under this objective.</div>'}
      </section>
      <section class="frontier-explainer"><div class="panel-heading"><span>DISCRETE FRONTIER</span><small>Measured points only</small></div>
        <p>Rings mark non-dominated measured configurations. No line segment or intermediate position represents an executable policy. Equivalent coordinates are grouped without changing their metrics.</p>
        <p class="fine-print">Virtual latency is simulated time. Provider calls are operation counts, not monetary estimates.</p>
      </section>
    </div>
  </section>`
}
