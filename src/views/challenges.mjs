import {escapeHtml, fmtNumber, fmtPercent, plural} from '../ui/format.mjs'
import {policyMeta} from '../lab/policies.mjs'
import {challengeStatus} from '../ui/challenge-status.mjs'

function winnerNames(evidence) {
  if (!evidence) return '—'
  if (evidence.outcome === 'NO_ACCEPTABLE_REPAIR') return 'No acceptable repair'
  return evidence.leaders.map(id => policyMeta(id).name).join(' / ')
}

function challengeRow(candidate) {
  const status = challengeStatus(candidate)
  return `<article class="challenge-row ${candidate.qualifies ? 'survives' : 'eliminated'}">
    <div class="challenge-policy"><span class="policy-code">${policyMeta(candidate.policyId).code}</span>
      <div><h3>${escapeHtml(policyMeta(candidate.policyId).name)}</h3><p>${escapeHtml(policyMeta(candidate.policyId).short)}</p></div>
    </div>
    <div class="challenge-result"><span>PRIMARY</span><strong class="${candidate.verdict.status}">${escapeHtml(candidate.verdict.status.toUpperCase())}</strong></div>
    <div class="challenge-result"><span>CHALLENGES</span><strong>${escapeHtml(status.label)}</strong><small>${status.state === 'evaluated' ? fmtPercent(status.passCount / status.total) : ''}</small></div>
    <div class="challenge-result"><span>COMBINED</span><strong class="${candidate.qualifies ? 'pass' : 'fail'}">${candidate.qualifies ? 'QUALIFIES' : 'ELIMINATED'}</strong></div>
    <div class="challenge-failures">
      ${status.failures.length ? `<details class="challenge-failure-list"><summary>${status.failures.length} failed ${plural(status.failures.length, 'invariant')}</summary>
        ${status.failures.map(f => `<div><strong>${escapeHtml(f.violation.check)}</strong><span>${f.scope === 'primary' ? 'Primary execution' : `Challenge ${String(f.index).padStart(2, '0')} · ${escapeHtml(f.scenario)}`}</span><p>${escapeHtml(f.violation.explanation)}</p><small class="mono">${f.violation.eventIds.join(' · ') || 'run-level'}</small></div>`).join('')}
      </details>` : status.state === 'evaluated' ? '<div class="challenge-clear">No failed evaluated challenge invariant.</div>' : ''}
    </div>
  </article>`
}

export function renderChallenges({evidence, challengeEvidence, challengeSeed, challengeCount, loading}) {
  const initial = winnerNames(evidence)
  const revised = winnerNames(challengeEvidence)
  const changed = challengeEvidence && JSON.stringify(evidence.leaders) !== JSON.stringify(challengeEvidence.leaders)
  return `<section class="challenges-view view-enter">
    <div class="view-heading">
      <div><span class="eyebrow">03 / BLACK SWAN CHALLENGE</span><h1>Break the winner.</h1>
        <p>Freeze the four policy configurations. Generate independent timing and fault cases. Re-run every candidate through the actual simulator and verifier.</p></div>
      <div class="challenge-seal"><span>PUBLIC DEMONSTRATION</span><strong>SEED 73</strong><small>Known generated cases · not genuinely unseen</small></div>
    </div>
    <div class="challenge-controls">
      <div class="challenge-config">
        <label class="field"><span>CHALLENGE SEED</span><div class="input-wrap"><input id="challenge-seed" type="number" min="0" max="4294967295" value="${challengeSeed}"><small>32-bit</small></div></label>
        <label class="field"><span>CHALLENGE COUNT</span><select id="challenge-count">${[4, 8, 12, 16].map(n => `<option ${n === challengeCount ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button class="secondary-action" data-action="new-challenge-seed">GENERATE NEW SEED</button>
        <button class="primary-action challenge-action" data-action="run-challenge" ${loading ? 'disabled' : ''}>
          <span>${challengeEvidence ? 'CHALLENGE AGAIN' : 'CHALLENGE THE WINNER'}</span><small>${challengeCount} generated cases · same four policies</small>
        </button>
      </div>
      <div class="freeze-note"><span>FROZEN CANDIDATES</span><strong>4 / 4</strong><p>Policy objects are validated and copied before challenge inputs are generated. No candidate can alter the verifier, scenario contract or recorded history.</p></div>
    </div>
    <div class="winner-transition ${challengeEvidence ? 'revealed' : ''}">
      <div class="winner-before"><span>PRIMARY WINNER</span><strong>${escapeHtml(initial)}</strong><small>Original experiment · ${fmtNumber(evidence.scenario.buyerCount)} ${plural(evidence.scenario.buyerCount, 'buyer')}</small></div>
      <div class="transition-arrow" aria-hidden="true"><span></span><b>${changed ? '→' : '='}</b></div>
      <div class="winner-after"><span>COMBINED WINNER</span><strong>${challengeEvidence ? escapeHtml(revised) : 'Awaiting challenge'}</strong><small>${challengeEvidence ? (changed ? 'The original winner did not survive.' : 'The original winner held.') : 'The result is never predetermined.'}</small></div>
    </div>
    ${challengeEvidence ? `<div class="challenge-matrix">
      <div class="matrix-heading"><span>POLICY</span><span>PRIMARY</span><span>CHALLENGES</span><span>COMBINED</span><span>FAILED INVARIANTS</span></div>
      ${challengeEvidence.candidates.map(challengeRow).join('')}
    </div>
    <div class="challenge-outcome ${challengeEvidence.outcome.toLowerCase()}">
      <div><span>ACTUAL COMBINED RANKING</span><strong>${escapeHtml(challengeEvidence.outcome.replaceAll('_', ' '))}</strong></div>
      <p>${challengeEvidence.leaders.length ? escapeHtml(challengeEvidence.leaders.map(id => policyMeta(id).name).join(' / ')) : 'No policy passed every required invariant and challenge.'}</p>
      <button class="secondary-action" data-action="use-challenge-evidence">INSPECT CHALLENGE EVIDENCE →</button>
    </div>` : `<div class="challenge-awaiting">
      <div class="awaiting-line"></div>
      <p>Run the primary incident first. Then generate a challenge set and compare the frozen policies against both the original contract and every new case.</p>
      <div class="challenge-steps"><span>01 Freeze configurations</span><span>02 Generate cases</span><span>03 Execute</span><span>04 Verify</span><span>05 Re-rank</span></div>
    </div>`}
  </section>`
}
