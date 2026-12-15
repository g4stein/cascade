import {escapeHtml, eventLabel, fmtMs, fmtNumber} from './format.mjs'

const seatLetters = ['A', 'B', 'C', 'D']

function seatLayout() {
  const seats = []
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 14; col++) {
      const curve = 34 * (1 - ((col - 6.5) / 7) ** 2)
      seats.push({id: `${seatLetters[row]}${col + 1}`, x: 320 + col * 31,
        y: 92 + row * 29 + curve, angle: (6.5 - col) * 1.6})
    }
  }
  return seats
}

const seats = seatLayout()

function routePoint(progress) {
  const p = Math.max(0, Math.min(1, progress))
  return {x: 238 + p * 500, y: 365 - Math.sin(Math.PI * p) * 108}
}

function requestTokens(visible, scenario, virtualMs) {
  const groups = new Map()
  for (const event of visible) {
    if (!['PaymentRequested', 'PaymentCommitted', 'PaymentReused', 'PaymentRejected',
      'ResponseReceived', 'ResponseLost', 'Timeout', 'TicketIssued'].includes(event.type)) continue
    const key = `${event.orderId}/${event.attemptId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(event)
  }
  const tokens = []
  for (const [key, events] of groups) {
    const request = events.find(e => e.type === 'PaymentRequested')
    if (!request) continue
    const result = events.find(e => ['PaymentCommitted', 'PaymentReused', 'PaymentRejected'].includes(e.type))
    const reply = events.find(e => ['ResponseReceived', 'ResponseLost'].includes(e.type))
    const timedOut = events.some(e => e.type === 'Timeout')
    const ticket = events.some(e => e.type === 'TicketIssued')
    let progress = 0
    let state = 'requested'
    if (!result) {
      progress = Math.min(1, Math.max(0, (virtualMs - request.virtualMs) / scenario.provider.processMs)) * 0.5
    } else if (!reply) {
      state = timedOut ? 'timeout' : 'committed'
      progress = timedOut ? 0.5 : 0.55 + Math.min(0.4, (virtualMs - result.virtualMs) /
        Math.max(1, result.virtualMs - request.virtualMs + scenario.provider.ackMs))
    } else {
      state = ticket ? 'ticket' : reply.type === 'ResponseLost' ? 'lost' : 'returned'
      progress = ticket ? 1 : 0.8
    }
    const point = routePoint(progress)
    tokens.push({key, attemptId: request.attemptId, orderId: request.orderId, x: point.x, y: point.y, state,
      eventId: (ticket ? events.find(e => e.type === 'TicketIssued') : reply ?? result ?? request).eventId})
  }
  return tokens
}

function receiptCards(charges, selectedEventId) {
  if (!charges.length) {
    return `<g class="receipt-empty"><rect x="270" y="447" width="460" height="52" rx="2"></rect>
      <text x="500" y="470" text-anchor="middle">NO RECEIPTS YET</text>
      <text x="500" y="485" text-anchor="middle" class="small">A receipt appears only after a provider commit</text></g>`
  }
  const visible = charges.slice(0, 4)
  const width = 218
  const start = 500 - (visible.length * (width + 12) - 12) / 2
  return visible.map((event, index) => {
    const duplicate = charges.length > 1
    const x = start + index * (width + 12)
    return `<g class="receipt ${duplicate ? 'duplicate' : ''} ${event.eventId === selectedEventId ? 'selected' : ''}"
      data-action="inspect-event" data-event-id="${event.eventId}" role="button" tabindex="0"
      aria-label="${escapeHtml(`Charge ${event.chargeId} at ${fmtMs(event.virtualMs)}`)}">
      <rect x="${x}" y="434" width="${width}" height="73" rx="2"></rect>
      <path d="M${x + width - 25} 434v73" class="receipt-rule"></path>
      <text x="${x + 13}" y="454" class="receipt-label">ORPHEUM / ${escapeHtml(event.seatId)}</text>
      <text x="${x + 13}" y="478" class="receipt-charge">CHARGE ${escapeHtml(event.chargeId)}</text>
      <text x="${x + 13}" y="495" class="receipt-time">${fmtMs(event.virtualMs)} · ${escapeHtml(event.orderId)}</text>
      <text x="${x + width - 12}" y="476" text-anchor="end" class="receipt-index">${String(index + 1).padStart(2, '0')}</text>
    </g>`
  }).join('')
}

function regularScene(visible, scenario, playbackState, selectedEventId, selectedOrderId) {
  const charges = visible.filter(e => e.type === 'PaymentCommitted' &&
    (!selectedOrderId || e.orderId === selectedOrderId))
  const tickets = visible.filter(e => e.type === 'TicketIssued' &&
    (!selectedOrderId || e.orderId === selectedOrderId))
  const rejected = visible.filter(e => e.type === 'ReservationRejected' &&
    (!selectedOrderId || e.orderId === selectedOrderId))
  const tokens = requestTokens(visible, scenario, playbackState.virtualMs)
  const timeout = visible.find(e => e.type === 'Timeout')
  const restart = visible.find(e => e.type === 'WorkerRestarted')
  const activeSeat = selectedOrderId ? scenario.orders.find(o => o.id === selectedOrderId)?.seatId : 'B12'
  return `<svg viewBox="0 0 1000 540" class="theater-svg" role="img" aria-label="Architectural miniature of the checkout incident">
    <defs>
      <linearGradient id="scene-ink" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--scene-canvas-end)"></stop><stop offset="1" stop-color="var(--scene-canvas)"></stop></linearGradient>
      <linearGradient id="copper-wash" x1="0" y1="0" x2="1" y2="1"><stop stop-color="var(--copper)" stop-opacity=".16"></stop><stop offset="1" stop-color="var(--copper)" stop-opacity="0"></stop></linearGradient>
      <pattern id="fine-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="var(--scene-line)" stroke-opacity=".28" stroke-width=".7"></path></pattern>
    </defs>
    <rect width="1000" height="540" fill="url(#scene-ink)" class="scene-background"></rect>
    <rect width="1000" height="540" fill="url(#fine-grid)"></rect>
    <ellipse cx="500" cy="150" rx="360" ry="190" fill="url(#copper-wash)"></ellipse>
    <path d="M244 42 Q500 -12 756 42" fill="none" stroke="var(--copper)" stroke-width="1.2"></path>
    <path d="M275 48 Q500 2 725 48" fill="none" stroke="var(--scene-line)" stroke-width="1"></path>
    <text x="500" y="31" text-anchor="middle" class="scene-label">ORPHEUM THEATRE · STAGE</text>
    <g class="theatre">
      ${seats.map(seat => {
        const hot = seat.id === activeSeat
        return `<g transform="translate(${seat.x} ${seat.y}) rotate(${seat.angle})" class="seat ${hot ? 'hot' : ''}">
          <rect x="-9" y="-8" width="18" height="17" rx="4"></rect><path d="M-8 5h16"></path>
          ${hot ? `<text y="2" text-anchor="middle">${escapeHtml(seat.id)}</text>` : ''}
        </g>`
      }).join('')}
    </g>
    <g class="building ticket-office">
      <path d="M86 322h214v150H86z"></path><path d="M74 322l29-30h214l-17 30"></path>
      <path d="M106 342h82v50h-82zM208 342h62v50h-62z"></path>
      <text x="193" y="440" text-anchor="middle" class="building-title">TICKET OFFICE</text>
      <text x="193" y="456" text-anchor="middle" class="building-sub">CHECKOUT / O42</text>
      <text x="147" y="371" text-anchor="middle" class="door-label">BUYER 042</text>
    </g>
    <g class="building payment-bank">
      <path d="M700 310h218v162H700z"></path><path d="M686 310l27-32h218l-13 32"></path>
      <path d="M720 331h178M720 347h178M720 363h178M720 379h178M720 395h178"></path>
      <text x="809" y="440" text-anchor="middle" class="building-title">PAYMENT PROVIDER</text>
      <text x="809" y="456" text-anchor="middle" class="building-sub">APPEND-ONLY LEDGER</text>
    </g>
    <path class="transaction-route" d="M238 365 C370 245 630 245 738 365"></path>
    <path class="transaction-route inner" d="M238 365 C370 245 630 245 738 365"></path>
    <text x="500" y="274" text-anchor="middle" class="route-label">PAYMENT REQUEST / ACKNOWLEDGMENT</text>
    <g class="request-tokens">
      ${tokens.map(token => `<g class="request-token ${token.state}" data-action="inspect-event" data-event-id="${token.eventId}" role="button" tabindex="0"
        transform="translate(${token.x} ${token.y})" aria-label="${escapeHtml(`Attempt ${token.attemptId} ${token.state}`)}">
        <circle r="15"></circle><text y="4" text-anchor="middle">${token.attemptId}</text>
      </g>`).join('')}
    </g>
    ${timeout ? `<g class="scene-flag danger-flag" transform="translate(500 310)"><rect x="-56" y="-15" width="112" height="30" rx="15"></rect><text y="4" text-anchor="middle">TIMEOUT ${fmtMs(timeout.virtualMs)}</text></g>` : ''}
    ${restart ? `<g class="scene-flag restart-flag" transform="translate(193 492)"><rect x="-58" y="-13" width="116" height="26" rx="13"></rect><text y="4" text-anchor="middle">WORKER RESTART</text></g>` : ''}
    ${tickets.length ? `<g class="ticket-stub" transform="translate(730 105)"><rect width="142" height="62" rx="2"></rect><text x="12" y="23">TICKET ISSUED</text><text x="12" y="43" class="mono">${escapeHtml(tickets[0].orderId)} · ${escapeHtml(tickets[0].seatId)}</text><path d="M108 0v62"></path></g>` : ''}
    ${rejected.length ? `<g class="rejected-mark" transform="translate(835 95)"><text text-anchor="middle">RESERVATION REJECTED</text></g>` : ''}
    <text x="58" y="48" class="scene-coordinate">CASCADE / INCIDENT 01</text>
    <text x="58" y="66" class="scene-coordinate small">VIRTUAL TIME ${fmtMs(Math.round(playbackState.virtualMs))}</text>
    <text x="942" y="48" text-anchor="end" class="scene-coordinate">${escapeHtml(scenario.id.toUpperCase())} · SEED ${scenario.seed}</text>
    <g class="receipts">${receiptCards(charges, selectedEventId)}</g>
  </svg>`
}

function aggregateScene(visible, scenario, playbackState, selectedEventId, selectedOrderId) {
  const tickets = new Set(visible.filter(e => e.type === 'TicketIssued').map(e => e.seatId))
  const reserved = new Set(visible.filter(e => e.type === 'SeatReserved').map(e => e.seatId))
  const charges = visible.filter(e => e.type === 'PaymentCommitted')
  const requests = visible.filter(e => e.type === 'PaymentRequested')
  const rejected = visible.filter(e => e.type === 'ReservationRejected')
  const recent = visible.filter(e => !selectedOrderId || e.orderId === selectedOrderId).slice(-8).reverse()
  return `<svg viewBox="0 0 1000 540" class="theater-svg aggregate-svg" role="img" aria-label="Flash sale aggregate activity">
    <defs><pattern id="fine-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="var(--scene-line)" stroke-opacity=".28" stroke-width=".7"></path></pattern></defs>
    <rect width="1000" height="540" fill="var(--scene-canvas)" class="scene-background"></rect><rect width="1000" height="540" fill="url(#fine-grid)"></rect>
    <text x="62" y="54" class="scene-label">FLASH SALE / 1,000 BUYERS · 100 SEATS</text>
    <text x="938" y="54" text-anchor="end" class="scene-coordinate">${escapeHtml(scenario.id.toUpperCase())} · SEED ${scenario.seed}</text>
    <g class="seat-grid">
      ${scenario.seats.map((seat, index) => {
        const x = 80 + (index % 10) * 34, y = 96 + Math.floor(index / 10) * 32
        return `<g transform="translate(${x} ${y})" class="mini-seat ${tickets.has(seat) ? 'ticketed' : reserved.has(seat) ? 'reserved' : ''}">
          <rect width="24" height="21" rx="3"></rect><text x="12" y="14" text-anchor="middle">${index + 1}</text></g>`
      }).join('')}
    </g>
    <g class="aggregate-metrics">
      <text x="470" y="112" class="aggregate-title">LIVE OPERATIONS</text>
      ${[
        ['Requests', requests.length],
        ['Committed charges', charges.length],
        ['Tickets issued', tickets.size],
        ['Reservations rejected', rejected.length]
      ].map(([label, value], i) => `<g transform="translate(470 ${142 + i * 58})">
        <text x="0" y="0" class="aggregate-label">${label.toUpperCase()}</text>
        <text x="0" y="27" class="aggregate-value">${fmtNumber(value)}</text>
        <rect x="140" y="-16" width="${Math.min(300, value * 2.4)}" height="3" class="aggregate-bar"></rect>
      </g>`).join('')}
    </g>
    <g transform="translate(470 390)">
      <text class="aggregate-title">RECENT TRANSACTIONS</text>
      ${recent.map((event, i) => `<g transform="translate(0 ${24 + i * 17})" class="aggregate-event" data-action="inspect-event" data-event-id="${event.eventId}" role="button" tabindex="0">
        <rect x="-5" y="-11" width="445" height="15" class="${event.eventId === selectedEventId ? 'selected' : ''}"></rect>
        <text class="mono">${fmtMs(event.virtualMs).padEnd(9)}</text><text x="78">${escapeHtml(event.orderId ?? 'RUN')}</text><text x="146">${escapeHtml(eventLabel(event.type))}</text>
      </g>`).join('')}
    </g>
    <text x="62" y="512" class="scene-coordinate">Aggregate renderer · no per-buyer DOM beyond 100 seat cells</text>
    <text x="938" y="512" text-anchor="end" class="scene-coordinate">${fmtMs(Math.round(playbackState.virtualMs))}</text>
  </svg>`
}

export function renderScene(options) {
  const {scenario, visibleEvents} = options
  return scenario.buyerCount > 100 ? aggregateScene(visibleEvents, scenario, options.playbackState,
    options.selectedEventId, options.selectedOrderId) : regularScene(visibleEvents, scenario,
    options.playbackState, options.selectedEventId, options.selectedOrderId)
}
