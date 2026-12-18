import {escapeHtml, fmtMs, fmtNumber, fmtPercent, plural, formatMoney} from '../ui/format.mjs'
import {policyMeta} from '../lab/policies.mjs'
import {renderTimeline, syncTimeline} from '../ui/timeline.mjs'
import {renderInspector} from '../ui/inspector.mjs'
import {visibleEventCount} from '../../lab/playback.mjs'

const showAIRepair = (scenario, execution, count) =>
  scenario.id === 'last-ticket' && execution.policy.id === 'fresh' && count === execution.events.length &&
  execution.events.filter(e => e.type === 'PaymentCommitted').length > 1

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

export function currentFrameState(execution, playbackState, selectedOrderId) {
  const prefix = execution.events.slice(0, visibleEventCount(execution.events, playbackState))
  const visible = selectedOrderId ? prefix.filter(event => event.orderId === selectedOrderId) : prefix
  const charges = visible.filter(event => event.type === 'PaymentCommitted')
  const tickets = visible.filter(event => event.type === 'TicketIssued')
  const rejected = visible.filter(event => event.type === 'ReservationRejected')
  const declined = visible.filter(event => event.type === 'OrderDeclined')
  const requests = visible.filter(event => event.type === 'PaymentRequested')
  const reuses = visible.filter(event => event.type === 'PaymentReused')
  const responses = visible.filter(event => event.type === 'ResponseReceived')
  const lost = visible.filter(event => event.type === 'ResponseLost')
  const timeouts = visible.filter(event => event.type === 'Timeout')
  const money = charges.reduce((total, event) => total + event.payload.amountMinor, 0)
  const seen = new Set()
  const duplicates = charges.filter(event => {
    const duplicate = seen.has(event.orderId)
    seen.add(event.orderId)
    return duplicate
  })
  const pendingTimeout = timeouts.at(-1) && !responses.length
  let title = 'Ready', tone = 'ready'
  if (duplicates.length) {
    title = execution.scenario.orders.length === 1 && charges.length === 2 ? 'Charged twice' : 'Duplicate charge recorded'
    tone = 'danger'
  }
  else if (!selectedOrderId && execution.scenario.orders.length > 1 && requests.length) {
    title = 'Checkout activity'; tone = 'copper'
  }
  else if (tickets.length) { title = 'Ticket confirmed'; tone = 'success' }
  else if (declined.length) { title = 'Payment declined'; tone = 'danger' }
  else if (rejected.length) { title = 'Reservation rejected'; tone = 'danger' }
  else if (pendingTimeout) { title = 'Acknowledgment late'; tone = 'danger' }
  else if (responses.length) { title = 'Response received'; tone = 'copper' }
  else if (charges.length === 1) { title = 'Awaiting confirmation'; tone = 'copper' }
  else if (requests.length) { title = 'Payment in flight'; tone = 'copper' }
  const latest = frame => frame.at(-1)
  let detail = 'No payment event is visible at this frame.'
  if (duplicates.length) detail = `Charge ${latest(duplicates).chargeId} committed at ${fmtMs(latest(duplicates).virtualMs)} after the retry.`
  else if (title === 'Checkout activity') detail = `${plural(requests.length, 'request')} recorded across all orders.`
  else if (declined.length) detail = `Payment declined at ${fmtMs(latest(declined).virtualMs)}. No ticket was issued.`
  else if (rejected.length) detail = `Seat ${latest(rejected).seatId} was already owned; no payment was attempted.`
  else if (reuses.length) detail = `The provider reused charge ${latest(reuses).chargeId} at ${fmtMs(latest(reuses).virtualMs)}; no new receipt was appended.`
  else if (tickets.length) detail = `Ticket issued for ${latest(tickets).orderId} at ${fmtMs(latest(tickets).virtualMs)}.`
  else if (lost.length) detail = `A provider response was lost at ${fmtMs(latest(lost).virtualMs)}. Checkout is still waiting.`
  else if (pendingTimeout) detail = `The client timeout fired at ${fmtMs(latest(timeouts).virtualMs)}.`
  else if (responses.length) detail = `Checkout received the provider response at ${fmtMs(latest(responses).virtualMs)}.`
  else if (charges.length === 1) detail = `Charge ${latest(charges).chargeId} committed at ${fmtMs(latest(charges).virtualMs)}. Checkout is waiting for confirmation.`
  else if (requests.length) detail = `Attempt ${latest(requests).attemptId} requested payment at ${fmtMs(latest(requests).virtualMs)}.`
  return {charges, tickets, money, title, tone, detail, visible}
}

function heroSubtitle(scenario) {
  if (scenario.id === 'last-ticket') return `One seat. One buyer. A ${fmtMs(scenario.client.timeoutMs)} timeout.`
  return scenario.description
}

function receiptButtons(charges, selectedEventId) {
  const seen = new Set()
  return charges.map(event => {
    const duplicate = seen.has(event.orderId)
    seen.add(event.orderId)
    const amount = formatMoney(event.payload.amountMinor)
    return `<button class="receipt-button ${duplicate ? 'duplicate' : ''} ${event.eventId === selectedEventId ? 'active' : ''}"
    type="button" data-action="inspect-event" data-event-id="${event.eventId}" data-reveal-inspector="true"
    aria-label="Inspect ${escapeHtml(event.chargeId)} at ${fmtMs(event.virtualMs)} for ${escapeHtml(amount)}">
    <span class="receipt-kicker">${duplicate ? 'Additional charge' : 'Payment receipt'}</span>
    <span>${escapeHtml(event.chargeId)} / ${fmtMs(event.virtualMs)}</span>
    <strong>${escapeHtml(amount)}</strong>
    <small>${escapeHtml(event.seatId)} · ${escapeHtml(event.orderId)}</small>
  </button>`
  }).join('')
}

function eventGuide(execution, hasPlayed) {
  if (!hasPlayed) return ''
  const events = execution.events
  const picks = [
    events.find(event => event.type === 'Timeout'),
    events.find(event => event.type === 'PaymentRequested' && event.attemptId === 2),
    events.find(event => event.type === 'ResponseReceived' && event.attemptId === 1),
    events.find(event => ['PaymentCommitted', 'PaymentReused'].includes(event.type) && event.attemptId === 2),
    events.find(event => event.type === 'TicketIssued')
  ].filter(Boolean)
  const unique = [...new Map(picks.map(event => [event.eventId, event])).values()]
    .sort((a, b) => events.indexOf(a) - events.indexOf(b))
  return `<div class="event-guide" aria-label="Guided replay key events"><span>KEY MOMENTS</span>
    ${unique.map(event => `<button type="button" data-action="seek-event" data-event-id="${event.eventId}"
      aria-label="Inspect ${escapeHtml(event.type)} at ${fmtMs(event.virtualMs)}, event ${event.eventId}">
      <strong>${escapeHtml(event.type === 'PaymentReused' ? 'Charge reused' : event.type === 'PaymentCommitted' ? 'Second commit' : event.type === 'ResponseReceived' ? 'Confirmation' : event.type === 'PaymentRequested' ? 'Retry request' : event.type)}</strong>
      <small>${fmtMs(event.virtualMs)} · ${event.eventId}</small></button>`).join('')}
    <button type="button" class="policy-compare" data-action="compare-policy" data-policy="${execution.policy.keyMode === 'order' ? 'fresh' : 'stable'}">
      ${execution.policy.keyMode === 'order' ? 'Return to Fresh Key' : 'Compare Stable Idempotency'}
    </button></div>`
}

function explainEvent(frame, candidate) {
  const ids = candidate.counterexample?.finding.eventIds ?? []
  const visibleIds = new Set(frame.visible.map(event => event.eventId))
  return ids.findLast(id => visibleIds.has(id)) ?? frame.tickets.at(-1)?.eventId ??
    frame.charges.at(-1)?.eventId ?? frame.visible.at(-1)?.eventId ?? null
}

export function renderIncident({config, scenario, evidence, candidate, execution, playbackState, selectedEventId,
  selectedOrderId, selectedPolicy, view, mode = 'laboratory', primaryAction = 'run', drawerOpen = false,
  hasPlayed = true, renderer = 'auto', runVersion = 0, loading = false}) {
  const meta = policyMeta(execution.policy.id)
  const frame = currentFrameState(execution, playbackState, selectedOrderId)
  const receiptFrame = selectedOrderId ? currentFrameState(execution, playbackState, null) : frame
  const explainId = explainEvent(frame, candidate)
  const orders = scenario.orders.length > 1 ? `<label class="field compact-field"><span>ORDER FOCUS</span>
    <select id="order-select"><option value="">All ${fmtNumber(scenario.orders.length)} orders</option>
    ${scenario.orders.map(o => `<option value="${o.id}" ${o.id === selectedOrderId ? 'selected' : ''}>${o.id} · ${o.seatId}</option>`).join('')}
    </select></label>` : ''
  return `<section class="incident-view ${mode} ${drawerOpen ? 'drawer-open' : ''} view-enter"
    data-run-version="${runVersion}" data-loading="${loading}">
    <div class="incident-stage-grid">
      <div class="incident-lede">
      <div class="hero-copy">
        <div class="eyebrow"><span class="pulse-dot"></span> DETERMINISTIC CHECKOUT INCIDENT</div>
        <h1>The last ticket<span class="title-dot">.</span></h1>
        <p>${escapeHtml(heroSubtitle(scenario))}</p>
      </div>
      <div class="hero-run">
        <div class="experiment-stamp"><span>EXPERIMENT</span><strong>${escapeHtml(scenario.id.toUpperCase())}</strong><small class="mono">SEED ${scenario.seed} · ${escapeHtml(evidence.engineVersion)}</small></div>
        <button class="primary-action" data-action="run-incident" ${config.invalid ? 'disabled' : ''}>
          <span>${primaryAction === 'play' ? 'PLAY INCIDENT' : primaryAction === 'replay' ? 'REPLAY' : 'RUN INCIDENT'}</span>
          <small>${primaryAction === 'play' ? 'Start this recorded run' : primaryAction === 'replay' ? 'Replay identical evidence' : 'Execute four policies'}</small>
        </button>
        <button class="adjust-link" data-action="open-drawer" aria-haspopup="dialog">Adjust timing</button>
      </div>
      </div>
      <div class="stage-frame"><div class="scene-panel stage-root" id="scene-panel" data-stage-root></div>
        <div class="stage-controls" aria-label="Stage view controls">
          <button type="button" data-action="stage-rotate" data-delta="-0.12" aria-label="Rotate theater left">‹</button>
          <button type="button" data-action="stage-reset" aria-label="Reset theater view">Reset view</button>
          <button type="button" data-action="stage-rotate" data-delta="0.12" aria-label="Rotate theater right">›</button>
          <button type="button" data-action="toggle-renderer" aria-pressed="${renderer === 'svg'}">${renderer === 'svg' ? 'Use 3D' : 'Use 2D'}</button>
        </div>
      </div>
      <div class="stage-receipts" id="stage-receipts" aria-label="Committed payment receipts">
        ${receiptButtons(receiptFrame.charges, selectedEventId)}
      </div>
      <div class="incident-outcome" id="incident-outcome">
        <span class="outcome-dot ${frame.tone}" aria-hidden="true"></span>
        <div><strong>${escapeHtml(frame.title)}</strong>
          <small>${plural(frame.tickets.length, 'ticket')} · ${escapeHtml(formatMoney(frame.money))} paid · ${plural(frame.charges.length, 'charge')}</small>
        </div>
        <p class="frame-detail" id="stage-status" aria-live="polite">${escapeHtml(frame.detail)}</p>
        <button class="see-why" data-action="inspect-event" data-reveal-inspector="true" data-event-id="${explainId ?? ''}" ${explainId ? '' : 'disabled'}>See why →</button>
        <a class="see-why incident-ai-link" href="#repair/ai" ${showAIRepair(scenario, execution, visibleEventCount(execution.events, playbackState)) ? '' : 'hidden'}>Follow the AI repair →</a>
        <span class="full-run-badge ${candidate.verdict.status}">Full run · ${escapeHtml(candidate.verdict.status.toUpperCase())}</span>
      </div>
    </div>
    <div id="timeline-slot" class="timeline-dock">${renderTimeline({execution, playbackState, selectedEventId,
      label: 'Incident timeline'})}</div>
    ${eventGuide(execution, hasPlayed)}
    <div class="laboratory-tools">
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
    </div>
    <div class="incident-workspace laboratory-only">
      <div class="scene-stack"></div>
      <button class="back-to-stage" data-action="back-to-stage" data-event-id="${selectedEventId ?? ''}">BACK TO STAGE</button>
      <div id="inspector-slot">${renderInspector({execution, candidate, scenario, playbackState,
        selectedEventId, selectedOrderId})}</div>
    </div>
  </section>`
}

export function syncIncident(root, {execution, candidate, scenario, playbackState, selectedEventId,
  selectedOrderId, view, seeking, stage, hasPlayed = true, theme = 'light', renderer = 'auto'}) {
  stage?.update({scenario, visibleEvents: view.visibleEvents, playbackState, selectedEventId, selectedOrderId,
    theme, renderer})
  const outcome = root.querySelector('#incident-outcome')
  const inspector = root.querySelector('#inspector-slot')
  if (outcome) {
    const key = `${view.visibleEvents.length}/${selectedEventId ?? ''}/${selectedOrderId ?? ''}`
    if (outcome.dataset.frame !== key) {
      outcome.dataset.frame = key
      const frame = currentFrameState(execution, playbackState, selectedOrderId)
      const explainId = explainEvent(frame, candidate)
      outcome.querySelector('.outcome-dot').className = `outcome-dot ${frame.tone}`
      outcome.querySelector('strong').textContent = frame.title
      outcome.querySelector('small').textContent =
        `${plural(frame.tickets.length, 'ticket')} · ${formatMoney(frame.money)} paid · ${plural(frame.charges.length, 'charge')}`
      const detail = outcome.querySelector('#stage-status')
      if (detail.textContent !== frame.detail) detail.textContent = frame.detail
      const why = outcome.querySelector('.see-why')
      why.dataset.eventId = explainId ?? ''
      why.disabled = !explainId
      outcome.querySelector('.incident-ai-link').hidden = !showAIRepair(scenario, execution, view.visibleEvents.length)
      const receipts = root.querySelector('#stage-receipts')
      const charges = selectedOrderId ? view.visibleEvents.filter(event => event.type === 'PaymentCommitted') : frame.charges
      const receiptKey = `${charges.at(-1)?.eventId ?? ''}/${charges.length}`
      if (receipts.dataset.commits !== receiptKey) {
        // Keep surviving receipt buttons mounted, even as later commits are added or rewound.
        const old = new Map([...receipts.children].map(button => [button.dataset.eventId, button]))
        const retained = new Set()
        const template = document.createElement('template')
        template.innerHTML = receiptButtons(charges, selectedEventId)
        for (const button of [...template.content.children]) {
          const id = button.dataset.eventId
          retained.add(id)
          if (!old.has(id)) receipts.append(button)
        }
        for (const [id, button] of old) if (!retained.has(id)) button.remove()
        receipts.dataset.commits = receiptKey
      }
      for (const button of receipts.children) button.classList.toggle('active', button.dataset.eventId === selectedEventId)
      if (inspector && !inspector.closest('.theater')) {
        const previous = inspector.firstElementChild
        const sameEvent = previous?.dataset.selectedEvent === (selectedEventId ?? '')
        const scrollTop = sameEvent ? previous.scrollTop : 0
        const rawOpen = sameEvent && previous.querySelector('.raw-event')?.open
        inspector.innerHTML = renderInspector({execution, candidate, scenario, playbackState,
          selectedEventId, selectedOrderId})
        inspector.firstElementChild.scrollTop = scrollTop
        if (rawOpen && inspector.querySelector('.raw-event')) inspector.querySelector('.raw-event').open = true
      }
    }
  }
  const orderSelect = root.querySelector('#order-select')
  if (orderSelect && orderSelect.value !== (selectedOrderId ?? '')) orderSelect.value = selectedOrderId ?? ''
  syncTimeline(root.querySelector('#timeline-slot'), {execution, playbackState, selectedEventId, seeking})
}
