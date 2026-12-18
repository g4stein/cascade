import {fmtMs, eventLabel, escapeHtml as esc} from '../ui/format.mjs'

const timeAndUnit = ms => fmtMs(ms).replace(' ms', '\u00a0ms')

export function mountTiming(root, counterexample, scenario) {
  const lanes = [counterexample.before, counterexample.after]
  const arrival = scenario.orders[0].atMs
  const deadline = scenario.requirements.deadlineMs
  const onClock = event => event.virtualMs - arrival
  const timeline = lanes.flatMap((run, lane) => run.events.map(event => ({...event, lane, ms: onClock(event)})))
    .sort((a, b) => a.ms - b.ms || a.lane - b.lane || Number(a.eventId.slice(1)) - Number(b.eventId.slice(1)))
  const limit = Math.ceil((deadline + 500) / 500) * 500
  const end = Math.max(deadline, timeline.at(-1).ms)
  const scale = Math.max(limit, end)
  const pos = ms => `${100 * Math.max(0, Math.min(scale, ms)) / scale}%`
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let time = 0, cursor = -1, animation = null, playing = false, previousClock, visibleKey
  root.innerHTML = `<div class="ar-timing">
    <div class="ar-timing-head"><span class="ar-kicker">${esc(counterexample.caseId)} · Lost acknowledgment</span>
      <strong>Deadline: ${fmtMs(deadline)}</strong></div>
    <div class="ar-transport">
      <button type="button" class="ar-primary" data-time="play">Play comparison</button>
      <button type="button" data-time="back" aria-label="Previous event">← Event</button>
      <button type="button" data-time="next" aria-label="Next event">Event →</button>
      <button type="button" data-time="end">Show result</button>
      <label><span>Virtual time</span><input aria-label="Comparison virtual time" type="range" min="0" max="${scale}" value="0" step="1"></label>
      <output>${fmtMs(0)}</output></div>
    <div class="ar-ruler"><span>0</span><span>${fmtMs(scale)}</span></div>
    ${lanes.map((_, i) => `<div class="ar-lane"><div class="ar-lane-title"><strong>${['Original repair', 'Revised repair'][i]}</strong>
      <span data-current></span></div><div class="ar-track" aria-hidden="true" style="--deadline:${pos(deadline)}">
      <span class="ar-wait"></span><span class="ar-lookup"></span><span class="ar-deadline"></span>
      <span class="ar-marker"></span><span class="ar-clock"></span></div>
      <p data-equation></p></div>`).join('')}
    <p class="ar-boundary" aria-live="polite"></p>
    <details><summary>Visible events</summary><ol class="ar-evidence ar-time-events"></ol></details>
  </div>`
  const slider = root.querySelector('input'), output = root.querySelector('output')
  const playButton = root.querySelector('[data-time="play"]')
  const laneNodes = [...root.querySelectorAll('.ar-lane')]
  const boundary = root.querySelector('.ar-boundary')
  const eventsList = root.querySelector('.ar-time-events')
  const boundaryText = text => { if (boundary.textContent !== text) boundary.textContent = text }

  function draw() {
    slider.value = Math.round(time)
    slider.setAttribute('aria-valuetext', fmtMs(Math.round(time)))
    output.value = fmtMs(Math.round(time))
    playButton.textContent = playing ? 'Pause comparison' : cursor === timeline.length - 1 ? 'Replay comparison' : 'Play comparison'
    const visible = timeline.slice(0, cursor + 1)
    for (const [i, lane] of laneNodes.entries()) {
      const events = visible.filter(e => e.lane === i)
      const lookup = events.find(e => e.type === 'LookupRequested')
      const ticket = events.find(e => e.type === 'TicketIssued')
      const started = events.some(e => e.type === 'OrderArrived')
      const track = lane.querySelector('.ar-track')
      track.style.setProperty('--clock', pos(time))
      track.style.setProperty('--wait', pos(lookup?.ms ?? (started ? time : 0)))
      track.style.setProperty('--lookup', pos(lookup ? ticket?.ms ?? time : 0))
      track.style.setProperty('--ticket', pos(ticket?.ms ?? 0))
      track.dataset.ticket = ticket ? (ticket.ms > deadline ? 'late' : 'on-time') : ''
    }
    if (visibleKey === cursor) return
    visibleKey = cursor
    for (const [i, lane] of laneNodes.entries()) {
      const events = visible.filter(event => event.lane === i)
      const lookup = events.find(e => e.type === 'LookupRequested')
      const ticket = events.find(e => e.type === 'TicketIssued')
      const current = events.at(-1)
      lane.querySelector('[data-current]').textContent = current ? `${current.eventId} · ${eventLabel(current.type)}` : 'Waiting to start'
      const equation = lane.querySelector('[data-equation]')
      equation.textContent = ticket && lookup ? `${timeAndUnit(lookup.ms)} timeout + ${timeAndUnit(ticket.ms - lookup.ms)} lookup = ${timeAndUnit(ticket.ms)}` : ''
      equation.dataset.tone = ticket ? ticket.ms > deadline ? 'fail' : 'pass' : ''
      if (i === 0 && ticket) {
        const delta = ticket.ms - deadline
        boundaryText(`Boundary check: ${fmtMs(ticket.ms)} − ${fmtMs(deadline)} = ${fmtMs(delta)} past the deadline.`)
      } else if (i === 0) boundaryText('Both lanes share one clock. Step an event to inspect what happened.')
    }
    eventsList.innerHTML = visible.map(e => `<li><time>${fmtMs(e.ms)}</time>
      <span>${e.lane ? 'Revised' : 'Original'} · ${esc(eventLabel(e.type))}</span>
      <code>${esc(e.eventId)}${e.parentEventId ? ` ← ${esc(e.parentEventId)}` : ''}</code></li>`).join('')
  }

  function seek(ms) {
    time = ms
    cursor = timeline.findLastIndex(e => e.ms <= time)
    draw()
  }
  function stop() {
    if (animation !== null) cancelAnimationFrame(animation)
    animation = null
    playing = false
    previousClock = undefined
  }
  function tick(clock) {
    const next = Math.min(end, time + (clock - (previousClock ?? clock)) * .65)
    previousClock = clock
    if (next >= end) stop()
    seek(next)
    if (playing) animation = requestAnimationFrame(tick)
  }
  slider.oninput = () => { stop(); seek(Number(slider.value)) }
  root.onclick = event => {
    const action = event.target.closest('[data-time]')?.dataset.time
    if (!action) return
    const wasPlaying = playing
    stop()
    if (action === 'play') {
      if (!wasPlaying) {
        if (reduced.matches) return seek(end)
        if (cursor === timeline.length - 1) { cursor = -1; time = 0 }
        playing = true
        animation = requestAnimationFrame(tick)
      }
    } else if (action === 'end') return seek(end)
    else {
      cursor = Math.min(timeline.length - 1, Math.max(-1, cursor + (action === 'next' ? 1 : -1)))
      time = timeline[cursor]?.ms ?? 0
    }
    draw()
  }
  const motionChange = () => { if (reduced.matches && playing) { stop(); draw() } }
  reduced.addEventListener('change', motionChange)
  draw()
  return () => { stop(); reduced.removeEventListener('change', motionChange) }
}
