import {eventLabel, escapeHtml as esc, fmtMs, fmtNumber as num} from '../ui/format.mjs'
import {buildDwellPlan, completedBoundaryText, laneOutcome, magnifierModel, summarizeCounterexample} from './repair-evidence.mjs'

const timeAndUnit = ms => fmtMs(ms).replace(' ms', '\u00a0ms')

export function mountTiming(root, counterexample, scenario) {
  const summary = summarizeCounterexample(counterexample, scenario)
  const {arrival, budget, deadlineAt, original, revised} = summary
  const lanes = [original, revised]
  const timeline = lanes.flatMap((lane, laneIndex) => lane.events.map(event => ({
    ...event, lane: laneIndex, ms: event.virtualMs - arrival
  }))).sort((a, b) => a.ms - b.ms || a.lane - b.lane || Number(a.eventId.slice(1)) - Number(b.eventId.slice(1)))
  const end = Math.max(budget, timeline.at(-1)?.ms ?? 0)
  const scale = Math.max(Math.ceil((budget + 500) / 500) * 500, end)
  const pos = ms => `${100 * Math.max(0, Math.min(scale, ms)) / scale}%`
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dwellPlan = buildDwellPlan(summary)
  const initialMagnifier = magnifierModel(summary, {overviewScale: scale})
  let time = 0
  let cursor = -1
  let animation = null
  let playing = false
  let previousClock
  let visibleKey
  let dwellUntil = 0
  let dwellIndex = 0

  root.innerHTML = `<div class="ar-timing">
    <div class="ar-timing-head">
      <div><span class="ar-kicker">${esc(counterexample.caseId)} · Lost acknowledgment</span>
        <p class="ar-timing-sub">Both repairs share one arrival-relative clock. Arrival ${fmtMs(arrival)} · deadline ${fmtMs(budget)} after arrival.</p></div>
      <strong>Deadline: ${fmtMs(budget)}</strong>
    </div>
    <div class="ar-transport">
      <button type="button" class="ar-primary" data-time="play" aria-label="Play comparison"><span class="ar-btn-long">Play comparison</span><span class="ar-btn-short">Play</span></button>
      <button type="button" data-time="back" aria-label="Previous event">←<span class="ar-btn-long"> Event</span></button>
      <button type="button" data-time="next" aria-label="Next event"><span class="ar-btn-long">Event </span>→</button>
      <button type="button" data-time="end" aria-label="Show result"><span class="ar-btn-long">Show result</span><span class="ar-btn-short">Result</span></button>
      <label><span>Virtual time</span><input aria-label="Comparison virtual time" type="range" min="0" max="${scale}" value="0" step="1"></label>
      <output>${fmtMs(0)}</output>
    </div>
    <div class="ar-overview" role="group" aria-label="Shared comparison timeline">
      <div class="ar-ruler"><span>0 ms · arrival</span><span class="ar-ruler-deadline">Deadline ${fmtMs(budget)}</span><span>${fmtMs(scale)}</span></div>
      <div class="ar-legend" aria-hidden="true"><span class="wait">Waiting</span><span class="lookup">Lookup recovery</span><span class="ticket">Ticket issued</span><span class="deadline">Deadline</span></div>
      ${lanes.map((lane, index) => `<div class="ar-lane" data-lane="${index}">
        <div class="ar-lane-title"><strong>${esc(lane.name)}</strong><span data-current></span></div>
        <div class="ar-track" aria-hidden="true" style="--deadline:${pos(budget)}">
          <span class="ar-wait"></span><span class="ar-lookup"></span><span class="ar-ticket-bar"></span>
          <span class="ar-deadline"></span><span class="ar-marker"></span><span class="ar-clock"></span>
        </div>
        <div class="ar-lane-meta"><p data-equation></p><span data-margin></span></div>
      </div>`).join('')}
    </div>
    <section class="ar-boundary-stage" aria-labelledby="ar-boundary-title">
      <div class="ar-boundary-head">
        <div><p class="ar-kicker">Magnified deadline inspection</p><h3 id="ar-boundary-title">The one-millisecond boundary</h3></div>
        <p class="ar-boundary-scale" data-scale-label>${esc(initialMagnifier.label)}</p>
      </div>
      <div class="ar-magnifier" data-magnifier data-state="pending">
        <div class="ar-mag-track" aria-hidden="true">
          <span class="ar-mag-ticks">${initialMagnifier.ticks.map((tick, index) => `<span style="left:${(index / (initialMagnifier.ticks.length - 1)) * 100}%"><i></i><b>${num(tick)}</b></span>`).join('')}</span>
          <span class="ar-mag-deadline" style="left:${initialMagnifier.deadlinePct}%" data-label="Deadline"></span>
          <span class="ar-mag-late" hidden></span>
          <span class="ar-mag-ticket" hidden data-label="Ticket"></span>
        </div>
        <p class="ar-mag-caption" data-mag-caption>${esc(initialMagnifier.caption)}</p>
      </div>
      <div class="ar-outcome-grid" aria-live="polite">
        ${lanes.map((lane, index) => `<article class="ar-result-card" data-result-lane="${index}" data-state="pending">
          <p class="ar-kicker">${esc(lane.name)}</p>
          <p class="ar-result-time" data-result-time>Pending</p>
          <p class="ar-result-status" data-result-status>Ticket not yet visible</p>
        </article>`).join('')}
      </div>
      <p class="ar-boundary" aria-live="polite"></p>
    </section>
    <details class="ar-visible-events"><summary>Visible events <span data-event-count>0 of ${timeline.length}</span></summary>
      <ol class="ar-evidence ar-time-events"></ol></details>
  </div>`

  const slider = root.querySelector('input')
  const output = root.querySelector('output')
  const playButton = root.querySelector('[data-time="play"]')
  const laneNodes = [...root.querySelectorAll('.ar-lane')]
  const resultCards = [...root.querySelectorAll('[data-result-lane]')]
  const boundary = root.querySelector('.ar-boundary')
  const eventsList = root.querySelector('.ar-time-events')
  const eventCount = root.querySelector('[data-event-count]')
  const magnifier = root.querySelector('[data-magnifier]')
  const scaleLabel = root.querySelector('[data-scale-label]')
  const magnifierCaption = root.querySelector('[data-mag-caption]')
  const ticketMarker = root.querySelector('.ar-mag-ticket')
  const lateMarker = root.querySelector('.ar-mag-late')
  const boundaryText = text => { if (boundary.textContent !== text) boundary.textContent = text }
  const playLabel = (long, short) => {
    playButton.setAttribute('aria-label', long)
    playButton.innerHTML = `<span class="ar-btn-long">${long}</span><span class="ar-btn-short">${short}</span>`
  }
  const resetDwellFrom = value => {
    dwellIndex = dwellPlan.findIndex(point => point.ms > value + 0.001)
    if (dwellIndex < 0) dwellIndex = dwellPlan.length
    dwellUntil = 0
  }

  function updateResultCard(index, visible) {
    const lane = lanes[index]
    const card = resultCards[index]
    const timeNode = card.querySelector('[data-result-time]')
    const statusNode = card.querySelector('[data-result-status]')
    if (!visible || lane.status === 'pending') {
      card.dataset.state = 'pending'
      timeNode.textContent = 'Pending'
      statusNode.textContent = 'Ticket not yet visible'
      return
    }
    card.dataset.state = lane.status
    timeNode.innerHTML = `${fmtMs(lane.elapsedMs)}<small>to ticket</small>`
    statusNode.textContent = lane.status === 'violated'
      ? `${fmtMs(lane.lateMs)} late · Deadline violated`
      : `${fmtMs(lane.remainingMs)} remaining · Deadline satisfied`
  }

  function updateMagnifier(originalVisible) {
    const model = magnifierModel(summary, {originalTicketVisible: originalVisible, overviewScale: scale})
    scaleLabel.textContent = model.label
    magnifierCaption.textContent = model.caption
    if (model.insideWindow && model.ticketPct !== null) {
      const left = Math.min(model.deadlinePct, model.ticketPct)
      const width = Math.abs(model.ticketPct - model.deadlinePct)
      ticketMarker.hidden = false
      ticketMarker.style.left = `${model.ticketPct}%`
      lateMarker.hidden = width === 0
      lateMarker.style.left = `${left}%`
      lateMarker.style.width = `${width}%`
      lateMarker.dataset.label = model.lateDelta >= 0
        ? `${fmtMs(model.lateDelta)} late`
        : `${fmtMs(-model.lateDelta)} early`
      magnifier.dataset.state = model.lateDelta >= 0 ? 'late' : 'on-time'
    } else {
      ticketMarker.hidden = true
      lateMarker.hidden = true
      magnifier.dataset.state = originalVisible ? 'outside-window' : 'pending'
    }
  }

  function draw() {
    slider.value = Math.round(time)
    slider.setAttribute('aria-valuetext', `${fmtMs(Math.round(time))} since arrival`)
    output.value = fmtMs(Math.round(time))
    playLabel(playing ? 'Pause comparison' : cursor === timeline.length - 1 ? 'Replay comparison' : 'Play comparison',
      playing ? 'Pause' : cursor === timeline.length - 1 ? 'Replay' : 'Play')
    const visible = timeline.slice(0, cursor + 1)
    for (const [index, lane] of laneNodes.entries()) {
      const events = visible.filter(event => event.lane === index)
      const lookup = events.find(event => event.type === 'LookupRequested')
      const ticket = events.find(event => event.type === 'TicketIssued')
      const started = events.some(event => event.type === 'OrderArrived')
      const track = lane.querySelector('.ar-track')
      track.style.setProperty('--clock', pos(time))
      track.style.setProperty('--wait', pos(lookup?.ms ?? (started ? time : 0)))
      track.style.setProperty('--lookup', pos(lookup ? ticket?.ms ?? time : 0))
      track.style.setProperty('--ticket', pos(ticket?.ms ?? 0))
      track.dataset.ticket = ticket ? (ticket.ms > budget ? 'late' : 'on-time') : ''
    }
    if (visibleKey === cursor) return
    visibleKey = cursor
    for (const [index, lane] of laneNodes.entries()) {
      const events = visible.filter(event => event.lane === index)
      const lookup = events.find(event => event.type === 'LookupRequested')
      const ticket = events.find(event => event.type === 'TicketIssued')
      const current = events.at(-1)
      lane.querySelector('[data-current]').textContent = current ? `${current.eventId} · ${eventLabel(current.type)}` : 'Waiting to start'
      const equation = lane.querySelector('[data-equation]')
      const margin = lane.querySelector('[data-margin]')
      if (ticket && lookup) {
        const waitMs = lookup.ms
        const lookupMs = ticket.ms - lookup.ms
        equation.textContent = `Waiting ${timeAndUnit(waitMs)} + lookup recovery ${timeAndUnit(lookupMs)} = ${timeAndUnit(ticket.ms)} to ticket`
        equation.dataset.tone = ticket.ms > budget ? 'fail' : 'pass'
        margin.textContent = ticket.ms > budget
          ? `${fmtMs(ticket.ms - budget)} past deadline`
          : `${fmtMs(budget - ticket.ms)} before deadline`
        margin.dataset.tone = ticket.ms > budget ? 'fail' : 'pass'
      } else {
        equation.textContent = ''
        equation.removeAttribute('data-tone')
        margin.textContent = ''
        margin.removeAttribute('data-tone')
      }
    }
    const originalVisible = visible.some(event => event.lane === 0 && event.type === 'TicketIssued')
    const revisedVisible = visible.some(event => event.lane === 1 && event.type === 'TicketIssued')
    updateResultCard(0, originalVisible)
    updateResultCard(1, revisedVisible)
    updateMagnifier(originalVisible)
    if (originalVisible && revisedVisible) boundaryText(completedBoundaryText(summary))
    else if (originalVisible) boundaryText(`Original repair: ${laneOutcome(original)}. Revised repair has not issued a ticket in the visible trace.`)
    else if (revisedVisible) boundaryText(`Revised repair: ${laneOutcome(revised)}. Original repair has not issued a ticket in the visible trace.`)
    else boundaryText('Both lanes share one clock. Step an event or play to inspect the deadline boundary.')
    eventsList.innerHTML = visible.map(event => `<li><time>${fmtMs(event.ms)}</time>
      <span>${event.lane ? 'Revised' : 'Original'} · ${esc(eventLabel(event.type))}${event.chargeId ? ` · ${esc(event.chargeId)}` : ''}</span>
      <code>${esc(event.eventId)}${event.parentEventId ? ` ← ${esc(event.parentEventId)}` : ''}</code></li>`).join('')
    eventCount.textContent = `${visible.length} of ${timeline.length}`
  }

  function seek(ms) {
    time = ms
    cursor = timeline.findLastIndex(event => event.ms <= time)
    draw()
  }

  function stop() {
    if (animation !== null) cancelAnimationFrame(animation)
    animation = null
    playing = false
    previousClock = undefined
    dwellUntil = 0
  }

  function tick(clock) {
    const previous = previousClock ?? clock
    previousClock = clock
    if (dwellUntil && clock < dwellUntil) {
      if (playing) animation = requestAnimationFrame(tick)
      return
    }
    dwellUntil = 0
    const delta = Math.min(80, Math.max(0, clock - previous)) * .65
    let next = Math.min(end, time + delta)
    const dwell = dwellPlan[dwellIndex]
    if (dwell && dwell.ms > time && next >= dwell.ms) {
      time = dwell.ms
      cursor = timeline.findLastIndex(event => event.ms <= time)
      draw()
      dwellUntil = clock + dwell.holdMs
      dwellIndex++
      if (playing) animation = requestAnimationFrame(tick)
      return
    }
    if (next >= end) {
      time = end
      cursor = timeline.findLastIndex(event => event.ms <= time)
      draw()
      stop()
      return
    }
    seek(next)
    if (playing) animation = requestAnimationFrame(tick)
  }

  slider.oninput = () => {
    stop()
    seek(Number(slider.value))
    resetDwellFrom(time)
  }
  root.onclick = event => {
    const action = event.target.closest('[data-time]')?.dataset.time
    if (!action) return
    const wasPlaying = playing
    stop()
    if (action === 'play') {
      if (!wasPlaying) {
        if (reduced.matches) return seek(end)
        if (cursor === timeline.length - 1) { cursor = -1; time = 0; dwellIndex = 0 }
        else resetDwellFrom(time)
        playing = true
        animation = requestAnimationFrame(tick)
      }
    } else if (action === 'end') {
      seek(end)
      resetDwellFrom(time)
      return
    } else {
      cursor = Math.min(timeline.length - 1, Math.max(-1, cursor + (action === 'next' ? 1 : -1)))
      time = timeline[cursor]?.ms ?? 0
      resetDwellFrom(time)
    }
    draw()
  }
  const motionChange = () => { if (reduced.matches && playing) { stop(); draw() } }
  reduced.addEventListener('change', motionChange)
  draw()
  return () => { stop(); reduced.removeEventListener('change', motionChange) }
}
