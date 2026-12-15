import {escapeHtml, eventLabel, fmtMs, eventTone, formatMoney} from './format.mjs'
import {policyMeta} from '../lab/policies.mjs'
import {visibleEventCount} from '../../lab/playback.mjs'

const traceIndexes = new WeakMap()

function describe(event, scenario) {
  const order = scenario.orders.find(o => o.id === event.orderId)
  const minor = event.payload.amountMinor ?? order?.amountMinor
  const amount = minor == null ? 'an unspecified amount' : formatMoney(minor)
  switch (event.type) {
    case 'OrderArrived': return `Buyer ${event.entityId} submitted ${event.orderId} for seat ${event.seatId}.`
    case 'SeatReserved': return `Seat ${event.seatId} was exclusively assigned to ${event.orderId}.`
    case 'ReservationRejected': return `Seat ${event.seatId} was already owned, so ${event.orderId} was rejected before payment.`
    case 'PaymentRequested': return `Attempt ${event.attemptId} requested ${amount} with payment key ${event.payload.key}.`
    case 'PaymentCommitted': return `The provider appended charge ${event.chargeId} for ${amount}. This is a new ledger entry.`
    case 'PaymentReused': return `The provider recognized the idempotency key and returned existing charge ${event.chargeId}. No new ledger entry was appended.`
    case 'PaymentRejected': return `The provider rejected the payment with outcome “${event.payload.outcome}”.`
    case 'ResponseDispatched': return `The provider dispatched a “${event.payload.outcome}” response for attempt ${event.attemptId}.`
    case 'ResponseReceived': return `Checkout received the “${event.payload.outcome}” response for attempt ${event.attemptId}.`
    case 'ResponseLost': return `A dispatched response was lost because ${event.payload.reason === 'restart' ? 'the checkout worker epoch had changed' : 'of an injected delivery fault'}.`
    case 'Timeout': return `The client timer expired before a successful acknowledgment for attempt ${event.attemptId}.`
    case 'WorkerRestarted': return 'The checkout worker restarted. In-flight listeners and timers from the old epoch are no longer valid.'
    case 'LookupRequested': return `Checkout requested durable provider state for ${event.orderId} after the timeout.`
    case 'LookupResult': return event.payload.outcome === 'found'
      ? `The provider lookup found existing charge ${event.chargeId}.`
      : `The provider lookup returned “${event.payload.outcome}”.`
    case 'LookupLost': return event.payload.reason === 'terminal'
      ? 'The lookup returned after the order had already reached a terminal state, so it was discarded.'
      : 'The provider lookup response belonged to a worker epoch that no longer exists.'
    case 'RetryExhausted': return `No retry remains within the configured budget for ${event.orderId}.`
    case 'TicketIssued': return `A ticket was issued for ${event.orderId}, backed by charge ${event.chargeId}.`
    case 'OrderDeclined': return 'The order reached a permanent decline terminal state. No ticket is valid.'
    case 'ReservationReleased': return `Seat ${event.seatId} was released because ${event.orderId} permanently declined.`
    case 'RunEnded': return event.payload.complete ? 'The deterministic run completed within its execution limits.' : `The run stopped at an execution limit: ${event.payload.reason}.`
    case 'RunStarted': return 'The deterministic event trace began.'
    default: return `Recorded ${eventLabel(event.type)} event.`
  }
}

function causalChain(event, byId) {
  const chain = []
  const seen = new Set()
  let cursor = event
  while (cursor && !seen.has(cursor.eventId)) {
    chain.push(cursor)
    seen.add(cursor.eventId)
    cursor = byId.get(cursor.parentEventId)
  }
  return chain.reverse()
}

export function renderInspector({execution, candidate, scenario, playbackState, selectedEventId, selectedOrderId}) {
  let index = traceIndexes.get(execution)
  if (!index) {
    index = new Map(execution.events.map((event, i) => [event.eventId, i]))
    traceIndexes.set(execution, index)
  }
  const count = visibleEventCount(execution.events, playbackState)
  const byId = {get: id => execution.events[index.get(id)]}
  const selected = byId.get(selectedEventId)
  const visible = selected && index.get(selectedEventId) < count ? selected : null
  const violations = candidate.verdict.violations.filter(v =>
    visible && v.eventIds.length && v.eventIds.every(id => index.get(id) < count) &&
    (v.eventIds.includes(visible.eventId) || (visible.orderId && v.orderId === visible.orderId)))
  const meta = policyMeta(execution.policy.id)
  if (!visible) {
    return `<aside class="inspector" id="inspector">
      <div class="panel-heading"><span>CAUSAL INSPECTOR</span><small>${escapeHtml(meta.code)} / ${escapeHtml(meta.name)}</small></div>
      <div class="inspector-empty">
        <span class="empty-glyph" aria-hidden="true">⌁</span>
        <h3>Select a recorded event</h3>
        <p>Choose a receipt, timeline marker, or transaction row. CASCADE will reconstruct its causal history from the immutable trace.</p>
      </div>
      <div class="verdict-summary ${candidate.verdict.status}">
        <span>FULL-RUN VERDICT</span>
        <strong>${escapeHtml(candidate.verdict.status.toUpperCase())}</strong>
        <small>${candidate.verdict.violations.length ? escapeHtml(candidate.verdict.violations.map(v => v.check).join(' · ')) : 'All required invariants passed.'}</small>
      </div>
    </aside>`
  }
  const chain = causalChain(visible, byId)
  const nearby = []
  const orderId = visible.orderId ?? selectedOrderId
  for (let i = count - 1; i >= 0 && nearby.length < 10; i--) {
    const event = execution.events[i]
    if (!orderId || event.orderId === orderId || event === visible) nearby.push(event)
  }
  nearby.reverse()
  return `<aside class="inspector" id="inspector" data-selected-event="${escapeHtml(visible.eventId)}">
    <div class="panel-heading"><span>CAUSAL INSPECTOR</span><small>${escapeHtml(meta.code)} / ${escapeHtml(meta.name)}</small></div>
    <div class="event-heading">
      <span class="event-index mono">${visible.eventId}</span>
      <div><h3 tabindex="-1">${escapeHtml(eventLabel(visible.type))}</h3><p class="mono">${fmtMs(visible.virtualMs)} · ${escapeHtml(visible.orderId ?? 'RUN')}</p></div>
      <span class="tone-dot ${eventTone(visible.type)}" aria-hidden="true"></span>
    </div>
    <p class="event-explanation">${escapeHtml(describe(visible, scenario))}</p>
    <dl class="event-facts">
      <div><dt>Order</dt><dd>${escapeHtml(visible.orderId ?? '—')}</dd></div>
      <div><dt>Buyer</dt><dd>${escapeHtml(visible.orderId ? visible.entityId : '—')}</dd></div>
      <div><dt>Seat</dt><dd>${escapeHtml(visible.seatId ?? '—')}</dd></div>
      <div><dt>Attempt</dt><dd>${visible.attemptId ?? '—'}</dd></div>
      <div><dt>Charge</dt><dd>${escapeHtml(visible.chargeId ?? '—')}</dd></div>
      <div><dt>Preceded by</dt><dd>${escapeHtml(byId.get(visible.parentEventId)?.type ? eventLabel(byId.get(visible.parentEventId).type) : '—')}</dd></div>
    </dl>
    <section class="causal-section">
      <div class="subheading"><span>CAUSAL CHAIN</span><small>${chain.length} recorded events</small></div>
      <ol class="causal-chain">
        ${chain.map((event, index) => `<li class="${event.eventId === visible.eventId ? 'current' : ''}">
          <button data-action="inspect-event" data-event-id="${event.eventId}">
            <span class="chain-index mono">${String(index + 1).padStart(2, '0')}</span>
            <span><strong>${escapeHtml(eventLabel(event.type))}</strong><small>${fmtMs(event.virtualMs)} · ${event.eventId}</small></span>
          </button></li>`).join('')}
      </ol>
    </section>
    ${violations.length ? `<section class="finding-block">
      <div class="subheading"><span>RECORDED FINDINGS AT THIS FRAME</span><small>Independent verifier</small></div>
      ${violations.slice(0, 3).map(v => `<div class="finding"><strong>${escapeHtml(v.check)}</strong><p>${escapeHtml(v.explanation)}</p><span class="mono">${v.eventIds.map(escapeHtml).join(' · ') || 'run-level'}</span></div>`).join('')}
    </section>` : ''}
    <section class="nearby-section">
      <div class="subheading"><span>RECENT VISIBLE EVENTS</span><small>Through ${nearby.at(-1)?.eventId ?? '—'}</small></div>
      <div class="nearby-events">${nearby.map(event => `<button class="${event.eventId === visible.eventId ? 'active' : ''}" data-action="inspect-event" data-event-id="${event.eventId}">
        <span class="mono">${fmtMs(event.virtualMs)}</span><span>${escapeHtml(eventLabel(event.type))}</span><small>${event.eventId}</small>
      </button>`).join('')}</div>
    </section>
    <details class="raw-event"><summary>Raw event data <span>JSON</span></summary><pre>${escapeHtml(JSON.stringify(visible, null, 2))}</pre></details>
    <div class="verdict-summary ${candidate.verdict.status}">
      <span>FULL-RUN VERDICT · SEPARATE FROM PLAYBACK</span>
      <strong>${escapeHtml(candidate.verdict.status.toUpperCase())}</strong>
      <small>${candidate.verdict.violations.length ? escapeHtml(candidate.verdict.violations.map(v => v.check).join(' · ')) : 'All required invariants passed.'}</small>
    </div>
  </aside>`
}
