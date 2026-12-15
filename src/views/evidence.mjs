import {escapeHtml, fmtMs, fmtNumber, fmtPercent, plural, formatRankingScore} from '../ui/format.mjs'
import {policyMeta} from '../lab/policies.mjs'

export function presetCommand(evidence, challengeSeed = evidence.challengeSeed ?? 73) {
  const base = `node lab/demo.mjs --scenario ${evidence.scenario.id} --seed ${evidence.scenario.seed}`
  if (!evidence.challenges.length) return base
  return `${base} --holdout-seed ${challengeSeed}`
}

export const reproductionCommand = identity => identity.command

function candidateBlock(candidate) {
  const meta = policyMeta(candidate.policyId)
  const m = candidate.verdict.metrics
  return `<article class="evidence-policy ${candidate.verdict.status}">
    <header><span class="policy-code">${meta.code}</span><div><h3>${escapeHtml(meta.name)}</h3><p class="mono">${candidate.policyId}</p></div>
      <span class="evidence-status">${escapeHtml(candidate.verdict.status.toUpperCase())}</span></header>
    <div class="digest-row"><span>TRACE DIGEST</span><code>${escapeHtml(candidate.digest)}</code></div>
    ${candidate.taskDigest ? `<div class="digest-row"><span>SCHEDULER EVIDENCE DIGEST</span><code>${escapeHtml(candidate.taskDigest)}</code></div>` : ''}
    <div class="evidence-metrics">
      <div><span>CHARGES</span><strong>${m.committedCharges}</strong></div>
      <div><span>DUPLICATES</span><strong class="${m.duplicateCharges ? 'fail' : ''}">${m.duplicateCharges}</strong></div>
      <div><span>TICKETS</span><strong>${m.confirmedTickets}</strong></div>
      <div><span>CALLS</span><strong>${m.providerCalls}</strong></div>
      <div><span>COMPLETION</span><strong>${fmtPercent(m.completionRate)}</strong></div>
      <div><span>VIRTUAL P95</span><strong>${fmtMs(m.virtualP95Ms)}</strong></div>
    </div>
    <div class="evidence-findings">
      ${candidate.verdict.violations.length ? candidate.verdict.violations.map(v => `<div><strong>${escapeHtml(v.check)}</strong><span>${escapeHtml(v.category)}</span><p>${escapeHtml(v.explanation)}</p><code>${v.eventIds.map(escapeHtml).join(' · ') || 'run-level'}</code></div>`).join('') :
        '<div class="clear">No invariant failure in this execution.</div>'}
    </div>
    <details><summary>Declarative policy configuration</summary><pre>${escapeHtml(JSON.stringify(candidate.execution.policy, null, 2))}</pre></details>
    ${candidate.counterexample ? `<div class="evidence-counterexample"><span>COUNTEREXAMPLE</span><p>${escapeHtml(candidate.counterexample.description)}</p><code>${candidate.counterexample.causalChain.join(' → ')}</code></div>` : ''}
  </article>`
}

export function renderEvidence({evidence, identity, selectedPolicy, importStatus, challengeSeed = 73}) {
  const candidate = evidence.candidates.find(c => c.policyId === selectedPolicy) ?? evidence.candidates[0]
  const scenario = evidence.scenario
  const command = identity.command
  const preset = presetCommand(evidence, challengeSeed)
  const filename = identity.filename
  return `<section class="evidence-view view-enter">
    <div class="view-heading">
      <div><span class="eyebrow">05 / EVIDENCE WORKSPACE</span><h1>Receipts for the receipts.</h1>
        <p>Every result is backed by canonical traces, independent findings and SHA-256 content identity. A digest proves reproducibility, not source authenticity.</p></div>
      <div class="evidence-actions">
        <button class="primary-action" data-action="download-evidence">DOWNLOAD EVIDENCE <small>Full experiment JSON</small></button>
        <button class="secondary-action" data-action="download-comparison">COMPARISON JSON</button>
        <button class="secondary-action" data-action="download-regression">REGRESSION TEST</button>
        <button class="secondary-action" data-action="copy-command">COPY REPRODUCTION</button>
      </div>
    </div>
    <div class="evidence-topline">
      <div><span>EXPERIMENT</span><strong>${escapeHtml(scenario.id)}</strong><small>${escapeHtml(scenario.description)}</small></div>
      <div><span>SCHEMA</span><strong>${evidence.schemaVersion}</strong><small>engine ${evidence.engineVersion}</small></div>
      <div><span>SEED</span><strong class="mono">${scenario.seed}</strong><small>${plural(evidence.challenges.length, 'challenge')}${evidence.challengeSeed === null ? '' : ` · seed ${evidence.challengeSeed}`}</small></div>
      <div><span>OUTCOME</span><strong class="${evidence.outcome === 'NO_ACCEPTABLE_REPAIR' ? 'fail' : ''}">${escapeHtml(evidence.outcome.replaceAll('_', ' '))}</strong><small>${escapeHtml(evidence.leaders.join(' / ') || 'none')}</small></div>
    </div>
    <div class="experiment-fingerprint"><span>EXPERIMENT FINGERPRINT</span><code>${escapeHtml(identity.fingerprint)}</code></div>
    <div class="evidence-grid">
      <div class="evidence-main">
        <section class="evidence-section">
          <div class="section-heading"><span>INVARIANT EVIDENCE</span><small>${evidence.candidates.length} policy traces</small></div>
          <div class="evidence-policies">${evidence.candidates.map(candidateBlock).join('')}</div>
        </section>
        <section class="evidence-section">
          <div class="section-heading"><span>SCENARIO CONTRACT</span><small>Validated input · not candidate-controlled</small></div>
          <div class="scenario-facts">
            <div><span>BUYERS</span><strong>${fmtNumber(scenario.buyerCount)}</strong></div>
            <div><span>SEATS</span><strong>${fmtNumber(scenario.seatCount)}</strong></div>
            <div><span>PROCESSING</span><strong>${fmtMs(scenario.provider.processMs)}</strong></div>
            <div><span>FIRST ACK</span><strong>${fmtMs(scenario.provider.ackMs)}</strong></div>
            <div><span>LOOKUP</span><strong>${fmtMs(scenario.provider.lookupMs)}</strong></div>
            <div><span>CLIENT TIMEOUT</span><strong>${fmtMs(scenario.client.timeoutMs)}</strong></div>
            <div><span>RETRY BUDGET</span><strong>${scenario.client.retryBudget}</strong></div>
            <div><span>DEADLINE</span><strong>${fmtMs(scenario.requirements.deadlineMs)}</strong></div>
          </div>
          <details class="scenario-json"><summary>Full scenario and fault contract</summary><pre>${escapeHtml(JSON.stringify(scenario, null, 2))}</pre></details>
        </section>
        <section class="evidence-section">
          <div class="section-heading"><span>SELECTED EVENT</span><small>${escapeHtml(candidate.policyId)}</small></div>
          ${candidate.counterexample ? `<div class="event-evidence"><p>${escapeHtml(candidate.counterexample.description)}</p>
            <div><span>RELATED EVENTS</span><code>${candidate.counterexample.relatedEventIds.join(' · ')}</code></div>
            <div><span>CAUSAL CHAIN</span><code>${candidate.counterexample.causalChain.join(' → ')}</code></div>
            <details><summary>Replayable reduced counterexample</summary><pre>${escapeHtml(JSON.stringify(candidate.counterexample.replay, null, 2))}</pre></details></div>` :
            '<div class="clear">No counterexample for this execution.</div>'}
        </section>
      </div>
      <aside class="evidence-side">
        <section class="evidence-section">
          <div class="section-heading"><span>REPLAY THIS EXACT EXPERIMENT</span><small>Local · no credentials</small></div>
          <p class="fine-print">Download the evidence, place <code>${escapeHtml(filename)}</code> in this repository directory or provide its quoted path, then run:</p>
          <pre class="command-block">${escapeHtml(command)}</pre>
          <p class="fine-print">The replay recomputes the complete scenario, policies, challenge inputs, events, digests, verdicts and ranking. It rejects any mismatch.</p>
          <div class="preset-reproduction">
            <span>RUN A NEW PRESET — NOT EXACT</span>
            <pre class="command-block muted-command">${escapeHtml(preset)}</pre>
            <p class="fine-print">This convenience command uses preset defaults and cannot reproduce custom confirmation, timeout, lookup latency, fault toggles or challenge count.</p>
          </div>
        </section>
        <section class="evidence-section">
          <div class="section-heading"><span>LOAD EVIDENCE</span><small>Schemas 3–4 · max 12 MB</small></div>
          <label class="file-drop"><input id="evidence-file" type="file" accept="application/json,.json"><span>SELECT EXPORTED JSON</span><small>Validated and replayed in an isolated worker</small></label>
          ${importStatus ? `<div class="import-status ${importStatus.type}">${escapeHtml(importStatus.message)}</div>` : ''}
        </section>
        <section class="evidence-section">
          <div class="section-heading"><span>ASSUMPTIONS</span><small>Supported behavior only</small></div>
          <ul class="assumption-list">
            <li>Virtual milliseconds, not wall-clock latency.</li>
            <li>Simulated append-only provider; no real money moves.</li>
            <li>Lookup latency is deterministic and configurable; ${fmtMs(scenario.provider.lookupMs)} in this contract.</li>
            <li>Worker restart is scoped to one order; provider state survives.</li>
            <li>No refunds, distributed consensus or production capacity model.</li>
          </ul>
        </section>
        <section class="evidence-section">
          <div class="section-heading"><span>RANKING</span><small>Actual engine output</small></div>
          <div class="evidence-ranking">${evidence.ranking.length ? evidence.ranking.map(r => `<div><span>#${r.rank}</span><strong>${escapeHtml(policyMeta(r.policyId).name)}</strong><code>${escapeHtml(formatRankingScore(r.score))}</code></div>`).join('') : '<p>No qualifying repair.</p>'}</div>
        </section>
      </aside>
    </div>
  </section>`
}
