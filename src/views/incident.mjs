import {escapeHtml, fmtMs, fmtNumber, fmtPercent, plural} from '../ui/format.mjs'
import {policyMeta} from '../lab/policies.mjs'
import {renderTimeline} from '../ui/timeline.mjs'
import {renderScene} from '../ui/scene.mjs'
import {renderInspector} from '../ui/inspector.mjs'

const scenarios = [
  ['last-ticket', 'Last Ticket · late acknowledgment'],
  ['healthy', 'Healthy checkout'],
  ['lost', 'Lost acknowledgment'],
  ['restart', 'Worker restart'],
  ['slow-lookup', 'Slow reconciliation lookup'],
  ['decline', 'Permanent decline'],
  ['contention', 'One seat · two buyers'],
  ['flash-sale', 'Flash sale · 1,000 buyers']
]

function controlValue(id, label, value, min, max, step = 1, suffix = 'ms') {
  return `<label class="field"><span>${label}</span><div class="input-wrap"><input id="${id}" data-config="${id}"
    type="number" min="${min}" max="${max}" step="${step}" value="${value}" inputmode="numeric"><small>${suffix}</small></div></label>`
}

function metricsStrip(candidate) {
  const m = candidate.verdict.metrics
  return `<div class="incident-metrics">
    <div><span>VERDICT</span><strong class="${candidate.verdict.status}">${escapeHtml(candidate.verdict.status.toUpperCase())}</strong></div>
    <div><span>CHARGES</span><strong>${fmtNumber(m.committedCharges)}</strong><small>${m.duplicateCharges ? plural(m.duplicateCharges, 'duplicate') : 'no duplicates'}</small></div>
    <div><span>TICKETS</span><strong>${fmtNumber(m.confirmedTickets)}</strong><small>${plural(m.successfulOrders, 'order')}</small></div>
    <div><span>PROVIDER CALLS</span><strong>${fmtNumber(m.providerCalls)}</strong><small>${plural(m.retryCount, 'retry', 'retries')}</small></div>
    <div><span>VIRTUAL P95</span><strong>${fmtMs(m.virtualP95Ms)}</strong><small>${fmtPercent(m.completionRate)} completion</small></div>
  </div>`
}

export function renderIncident({config, scenario, evidence, candidate, execution, playbackState, selectedEventId,
  selectedOrderId, selectedPolicy, view, mode = 'laboratory'}) {
  const meta = policyMeta(execution.policy.id)
  const orders = scenario.orders.length > 1 ? `<label class="field compact-field"><span>ORDER FOCUS</span>
    <select id="order-select"><option value="">All ${fmtNumber(scenario.orders.length)} orders</option>
    ${scenario.orders.map(o => `<option value="${o.id}" ${o.id === selectedOrderId ? 'selected' : ''}>${o.id} · ${o.seatId}</option>`).join('')}
    </select></label>` : ''
  return `<section class="incident-view ${mode} view-enter">
    <div class="incident-masthead">
      <div class="hero-copy">
        <div class="eyebrow"><span class="pulse-dot"></span> DETERMINISTIC CHECKOUT INCIDENT</div>
        <h1>The Last Ticket<span class="title-dot">.</span></h1>
        <p>One seat. One buyer. Two charges.<br><em>Find out where checkout went wrong.</em></p>
      </div>
      <div class="hero-run">
        <div class="experiment-stamp"><span>EXPERIMENT</span><strong>${escapeHtml(scenario.id.toUpperCase())}</strong><small class="mono">SEED ${scenario.seed} · ${escapeHtml(evidence.engineVersion)}</small></div>
        <button class="primary-action" data-action="run-incident" ${config.invalid ? 'disabled' : ''}>
          <span>RUN INCIDENT</span><small>Execute all four policies</small>
        </button>
      </div>
    </div>
    <div class="incident-toolbar">
      <label class="field scenario-field"><span>SCENARIO</span><select id="scenario-select" data-config="scenario">
        ${scenarios.map(([id, name]) => `<option value="${id}" ${id === config.scenario ? 'selected' : ''}>${name}</option>`).join('')}
      </select></label>
      ${controlValue('confirmationMs', 'CONFIRMATION', config.confirmationMs, 100, 3000)}
      ${controlValue('lookupMs', 'LOOKUP LATENCY', config.lookupMs, 0, 3000)}
      <label class="field"><span>OBSERVING POLICY</span><select id="policy-select" aria-label="Observed policy">
        ${['fresh', 'extended', 'stable', 'reconcile'].map(id => `<option value="${id}" ${id === selectedPolicy ? 'selected' : ''}>${policyMeta(id).code} · ${policyMeta(id).name}</option>`).join('')}
      </select></label>
      ${orders}
      <div class="boundary-set" role="group" aria-label="Boundary experiments">
        <span>BOUNDARY</span>
        ${[999, 1000, 1001].map(ms => `<button data-action="boundary" data-ms="${ms}" class="${config.confirmationMs === ms ? 'active' : ''}">${ms}</button>`).join('')}
      </div>
      <span class="policy-note">${escapeHtml(meta.short)}</span>
    </div>
    <details class="advanced-panel"><summary>ADVANCED CONTROLS <span>timeout · seed · faults</span></summary>
      <div class="disaster-deck">
        <div class="deck-title"><span>CONTROLLED DISASTER</span><small>Environment controls execute through the same simulator</small></div>
        ${controlValue('timeoutMs', 'CLIENT TIMEOUT', config.timeoutMs, 200, 4000)}
        ${controlValue('seed', 'SEED', config.seed, 0, 4294967295, 1, '')}
        <div class="toggle-stack">
          <label class="toggle"><input id="lost-toggle" data-config="lost" type="checkbox" ${config.lost ? 'checked' : ''}><span></span>LOST ACK</label>
          <label class="toggle"><input id="restart-toggle" data-config="restart" type="checkbox" ${config.restart ? 'checked' : ''}><span></span>RESTART</label>
        </div>
      </div>
    </details>
    ${metricsStrip(candidate)}
    <div class="incident-workspace">
      <div class="scene-stack">
        <div class="scene-panel" id="scene-panel">${renderScene({scenario, visibleEvents: view.visibleEvents,
          playbackState, selectedEventId, selectedOrderId})}</div>
        <div id="timeline-slot">${renderTimeline({execution, playbackState, selectedEventId, label: 'Incident timeline'})}</div>
      </div>
      <div id="inspector-slot">${renderInspector({execution, candidate, scenario, playbackState,
        selectedEventId, selectedOrderId})}</div>
    </div>
  </section>`
}

export function syncIncident(root, {scenario, execution, candidate, playbackState, selectedEventId,
  selectedOrderId, view, seeking}) {
  const scene = root.querySelector('#scene-panel')
  if (scene) scene.innerHTML = renderScene({scenario, visibleEvents: view.visibleEvents, playbackState,
    selectedEventId, selectedOrderId})
  const inspector = root.querySelector('#inspector-slot')
  if (inspector) inspector.innerHTML = renderInspector({execution, candidate, scenario, playbackState,
    selectedEventId, selectedOrderId})
  const orderSelect = root.querySelector('#order-select')
  if (orderSelect) orderSelect.value = selectedOrderId ?? ''
  if (!seeking) {
    const timeline = root.querySelector('#timeline-slot')
    if (timeline) timeline.innerHTML = renderTimeline({execution, playbackState, selectedEventId,
      label: 'Incident timeline'})
  }
}
