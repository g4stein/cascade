import {escapeHtml, fmtMs, fmtNumber, fmtPercent, shortDigest, plural, formatRankingScore} from '../ui/format.mjs'
import {policyMeta} from '../lab/policies.mjs'
import {renderTimeline, syncTimeline} from '../ui/timeline.mjs'

function rankFor(evidence, id) {
  return evidence.ranking.find(r => r.policyId === id)?.rank ?? null
}

function outcomeText(evidence) {
  if (evidence.outcome === 'NO_ACCEPTABLE_REPAIR') return 'No acceptable repair'
  if (evidence.outcome === 'TIE') return `Tie · ${evidence.leaders.map(id => policyMeta(id).name).join(' / ')}`
  return `Winner · ${policyMeta(evidence.leaders[0]).name}`
}

function card(candidate, evidence, selectedPolicy, track) {
  const meta = policyMeta(candidate.policyId)
  const m = candidate.verdict.metrics
  const rank = rankFor(evidence, candidate.policyId)
  const firstFailure = candidate.verdict.violations[0]
  const liveCharges = track?.charges.length ?? 0
  const liveTickets = track?.tickets.length ?? 0
  return `<article class="future-card ${candidate.qualifies ? 'qualifies' : 'eliminated'} ${candidate.policyId === selectedPolicy ? 'selected' : ''}"
    data-policy-card="${candidate.policyId}">
    <button class="future-select" data-action="select-policy" data-policy="${candidate.policyId}" aria-label="Inspect ${escapeHtml(meta.name)}"></button>
    <header>
      <span class="policy-code">${meta.code}</span>
      <div><h3>${escapeHtml(meta.name)}</h3><p>${escapeHtml(meta.short)}</p></div>
      <span class="rank-mark">${rank ? `#${rank}` : candidate.qualifies ? '—' : 'OUT'}</span>
    </header>
    <div class="branch-viz" aria-hidden="true">
      <span class="branch-origin"></span><span class="branch-line"></span>
      <span class="branch-node node-1 ${liveCharges > 0 ? 'lit' : ''}"></span>
      <span class="branch-node node-2 ${liveCharges > 1 ? 'duplicate lit' : ''}"></span>
      <span class="branch-node node-ticket ${liveTickets ? 'lit' : ''}"></span>
      <span class="branch-progress" style="width:${track ? Math.min(100, (track.virtualMs / Math.max(1, candidate.execution.events.at(-1)?.virtualMs ?? 1)) * 100) : 0}%"></span>
    </div>
    <div class="future-live"><span>LIVE AT CLOCK</span><strong data-live-charges>${liveCharges}</strong><small>${plural(liveCharges, 'charge')} · ${plural(liveTickets, 'ticket')}</small></div>
    <dl class="future-metrics">
      <div><dt>Verdict</dt><dd class="${candidate.verdict.status}">${escapeHtml(candidate.verdict.status.toUpperCase())}</dd></div>
      <div><dt>Charges</dt><dd>${m.committedCharges}</dd></div>
      <div><dt>Duplicates</dt><dd class="${m.duplicateCharges ? 'fail' : ''}">${m.duplicateCharges}</dd></div>
      <div><dt>Tickets</dt><dd>${m.confirmedTickets}</dd></div>
      <div><dt>Calls</dt><dd>${m.providerCalls}</dd></div>
      <div><dt>Completion</dt><dd>${fmtPercent(m.completionRate)}</dd></div>
      <div><dt>Virtual p95</dt><dd>${fmtMs(m.virtualP95Ms)}</dd></div>
      <div><dt>Digest</dt><dd class="mono digest-cell">${shortDigest(candidate.digest)}</dd></div>
    </dl>
    <footer>${candidate.qualifies ? `<span class="qualify-label">QUALIFIES</span><span>${candidate.verdict.violations.length ? '' : 'All invariants pass'}</span>` :
      `<span class="eliminate-label">ELIMINATED</span><span>${escapeHtml(firstFailure?.check ?? 'Did not qualify')}</span>`}</footer>
  </article>`
}

function detail(candidate, evidence, playbackState) {
  const meta = policyMeta(candidate.policyId)
  const counterexample = candidate.counterexample
  return `<section class="future-detail">
    <div class="detail-title"><span class="policy-code">${meta.code}</span><div><span>SELECTED BRANCH</span><h2>${escapeHtml(meta.name)}</h2></div></div>
    <p class="detail-description">${escapeHtml(meta.description)}</p>
    <div class="policy-config">
      <span>DECLARATIVE POLICY</span>
      <pre>${escapeHtml(JSON.stringify(candidate.execution.policy, null, 2))}</pre>
    </div>
    <div class="detail-verdict ${candidate.verdict.status}">
      <span>INDEPENDENT VERDICT</span><strong>${escapeHtml(candidate.verdict.status.toUpperCase())}</strong>
      <p>${escapeHtml(candidate.verdict.explanation)}</p>
    </div>
    ${candidate.verdict.violations.length ? `<div class="detail-findings">
      ${candidate.verdict.violations.map(v => `<div><strong>${escapeHtml(v.check)}</strong><p>${escapeHtml(v.explanation)}</p><span class="mono">${v.eventIds.join(' · ') || 'run-level'}</span></div>`).join('')}
    </div>` : '<div class="all-clear">No required invariant failed in this execution.</div>'}
    ${counterexample ? `<div class="counterexample-note"><span>COUNTEREXAMPLE</span><p>${escapeHtml(counterexample.description)}</p><small class="mono">${counterexample.causalChain.join(' → ')}</small></div>` : ''}
    <div class="detail-footer"><span>Clock</span><strong class="mono">${fmtMs(Math.round(playbackState.virtualMs))}</strong><span>Ranking is computed by the Phase 2 engine, not the interface.</span></div>
  </section>`
}

export function renderFutures({evidence, scenario, playbackState, selectedPolicy, selectedEventId, allView}) {
  const candidate = evidence.candidates.find(c => c.policyId === selectedPolicy) ?? evidence.candidates[0]
  const selectedExecution = candidate.execution
  return `<section class="futures-view view-enter">
    <div class="view-heading">
      <div><span class="eyebrow">02 / SYNCHRONIZED REPAIR FUTURES</span><h1>Four ways to answer a timeout.</h1>
        <p>One environmental input, four constrained policies, one shared virtual clock. The fixed reference implementations are evaluated by the independent verifier.</p></div>
      <div class="outcome-seal ${evidence.outcome.toLowerCase()}"><span>COMBINED OUTCOME</span><strong>${escapeHtml(outcomeText(evidence))}</strong><small>${evidence.engineVersion} · schema ${evidence.schemaVersion}</small></div>
    </div>
    <div class="futures-grid">
      ${evidence.candidates.map(c => card(c, evidence, candidate.policyId, allView.find(t => t.policyId === c.policyId))).join('')}
    </div>
    <div id="futures-timeline">${renderTimeline({execution: selectedExecution, playbackState, selectedEventId,
      horizon: Math.max(...evidence.candidates.map(c => c.execution.events.at(-1)?.virtualMs ?? 0)),
      label: 'Synchronized policy timeline'})}</div>
    <div class="futures-lower">
      ${detail(candidate, evidence, playbackState)}
      <aside class="ranking-panel">
        <div class="panel-heading"><span>ACTUAL RANKING</span><small>${escapeHtml(evidence.outcome)}</small></div>
        ${evidence.ranking.length ? `<ol>${evidence.ranking.map(r => `<li class="${r.rank === 1 ? 'leader' : ''}">
          <span class="rank-number">${String(r.rank).padStart(2, '0')}</span>
          <div><strong>${escapeHtml(policyMeta(r.policyId).name)}</strong><small>${escapeHtml(formatRankingScore(r.score))}</small></div>
        </li>`).join('')}</ol>` : '<div class="no-repair"><strong>NO ACCEPTABLE REPAIR</strong><p>Every policy failed at least one required invariant or challenge.</p></div>'}
        <div class="ranking-note"><span>Ranking rules</span><p>Invariant qualification first, then completion, provider calls per completed order, virtual p95 and policy complexity. Ties share rank.</p></div>
        <div class="reference-note"><strong>FIXED REFERENCE IMPLEMENTATIONS</strong><p>These are not live AI-generated repairs. Candidate configurations are validated data objects.</p></div>
      </aside>
    </div>
  </section>`
}

export function syncFutures(root, {evidence, selectedPolicy, playbackState, selectedEventId, allView, seeking}) {
  for (const candidate of evidence.candidates) {
    const cardEl = root.querySelector(`[data-policy-card="${candidate.policyId}"]`)
    const track = allView.find(t => t.policyId === candidate.policyId)
    if (!cardEl || !track) continue
    cardEl.classList.toggle('selected', candidate.policyId === selectedPolicy)
    const charge = cardEl.querySelector('[data-live-charges]')
    if (charge) charge.textContent = track.charges.length
    const live = cardEl.querySelector('.future-live small')
    if (live) live.textContent = `${plural(track.charges.length, 'charge')} · ${plural(track.tickets.length, 'ticket')}`
    const progress = cardEl.querySelector('.branch-progress')
    if (progress) {
      const max = Math.max(1, candidate.execution.events.at(-1)?.virtualMs ?? 1)
      progress.style.width = `${Math.min(100, (playbackState.virtualMs / max) * 100)}%`
    }
  }
  const candidate = evidence.candidates.find(c => c.policyId === selectedPolicy) ?? evidence.candidates[0]
  syncTimeline(root.querySelector('#futures-timeline'), {execution: candidate.execution, playbackState,
    selectedEventId, seeking})
}
