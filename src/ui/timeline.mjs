import {escapeHtml, eventLabel, fmtMs, eventTone} from './format.mjs'

const markerTypes = new Set(['OrderArrived', 'PaymentRequested', 'PaymentCommitted', 'PaymentReused',
  'PaymentRejected', 'ResponseLost', 'Timeout', 'WorkerRestarted', 'LookupRequested', 'LookupResult',
  'RetryExhausted', 'TicketIssued', 'OrderDeclined', 'ReservationRejected', 'RunEnded'])

function sampleMarkers(events, selectedEventId) {
  const candidates = events.filter(e => markerTypes.has(e.type))
  if (candidates.length <= 80) return candidates
  const step = candidates.length / 80
  const sampled = Array.from({length: 80}, (_, i) => candidates[Math.floor(i * step)])
  const selected = candidates.find(e => e.eventId === selectedEventId)
  if (selected && !sampled.includes(selected)) sampled[sampled.length - 1] = selected
  return sampled
}

function timelineMarkers(events, selectedEventId, maxMs) {
  return sampleMarkers(events, selectedEventId).map(event => `<button class="timeline-marker ${eventTone(event.type)} ${event.eventId === selectedEventId ? 'selected' : ''}"
    style="left:${(event.virtualMs / maxMs) * 100}%" data-action="inspect-event" data-event-id="${event.eventId}"
    title="${escapeHtml(`${eventLabel(event.type)} · ${fmtMs(event.virtualMs)} · ${event.eventId}`)}"
    aria-label="${escapeHtml(`${eventLabel(event.type)} at ${fmtMs(event.virtualMs)}`)}"></button>`).join('')
}

export function renderTimeline({execution, playbackState, selectedEventId, label = 'Virtual timeline', horizon}) {
  const events = execution.events
  const maxMs = Math.max(1, horizon ?? events.at(-1)?.virtualMs ?? 1)
  const current = Math.min(playbackState.virtualMs, maxMs)
  const progress = (current / maxMs) * 100
  return `<div class="timeline" aria-label="${escapeHtml(label)}">
    <div class="timeline-controls">
      <div class="transport" role="group" aria-label="Playback controls">
        <button class="icon-button" data-action="restart" title="Restart (Home)" aria-label="Restart">↺</button>
        <button class="icon-button" data-action="step-back" title="Previous event (Left arrow)" aria-label="Previous event">‹</button>
        <button class="play-button" data-action="${playbackState.playing ? 'pause' : 'play'}" aria-label="${playbackState.playing ? 'Pause' : 'Play'}">
          <span aria-hidden="true">${playbackState.playing ? 'Ⅱ' : '▶'}</span>${playbackState.playing ? 'PAUSE' : 'PLAY'}
        </button>
        <button class="icon-button" data-action="step-forward" title="Next event (Right arrow)" aria-label="Next event">›</button>
        <button class="icon-button" data-action="end" title="Final event (End)" aria-label="Final event">⇥</button>
      </div>
      <div class="time-readout mono"><span>${fmtMs(Math.round(current))}</span><small>of ${fmtMs(maxMs)}</small></div>
      <label class="speed-control"><span>SPEED</span><select id="playback-speed" aria-label="Playback speed">
        ${[0.5, 1, 2, 4].map(speed => `<option value="${speed}" ${speed === playbackState.speed ? 'selected' : ''}>${speed}×</option>`).join('')}
      </select></label>
    </div>
    <div class="timeline-track">
      <input id="timeline-range" class="timeline-range" type="range" min="0" max="${maxMs}" step="1" value="${Math.round(current)}" aria-label="Seek virtual time">
      <div class="timeline-rail" aria-hidden="true"><span class="timeline-progress" style="width:${progress}%"></span></div>
      <div class="timeline-markers" aria-label="Significant event markers">
        ${timelineMarkers(events, selectedEventId, maxMs)}
      </div>
    </div>
  </div>`
}

export function syncTimeline(slot, {execution, playbackState, selectedEventId, seeking}) {
  if (!slot) return
  const range = slot.querySelector('.timeline-range')
  const current = Math.min(playbackState.virtualMs, Number(range.max))
  const play = slot.querySelector('.play-button')
  const action = playbackState.playing ? 'pause' : 'play'
  if (play.dataset.action !== action) {
    play.dataset.action = action
    play.setAttribute('aria-label', playbackState.playing ? 'Pause' : 'Play')
    play.firstElementChild.textContent = playbackState.playing ? 'Ⅱ' : '▶'
    play.lastChild.textContent = playbackState.playing ? 'PAUSE' : 'PLAY'
  }
  slot.querySelector('.time-readout span').textContent = fmtMs(current)
  slot.querySelector('.timeline-progress').style.width = `${(current / Number(range.max)) * 100}%`
  if (!seeking) range.value = current
  const markers = slot.querySelector('.timeline-markers')
  if (markers.dataset.selection === (selectedEventId ?? '')) return
  markers.dataset.selection = selectedEventId ?? ''
  const selected = selectedEventId && [...markers.children].find(marker => marker.dataset.eventId === selectedEventId)
  if (!selected && selectedEventId && markers.children.length === 80 &&
      execution.events.some(event => event.eventId === selectedEventId && markerTypes.has(event.type))) {
    markers.innerHTML = timelineMarkers(execution.events, selectedEventId, Number(range.max))
  } else {
    markers.querySelector('.selected')?.classList.remove('selected')
    selected?.classList?.add('selected')
  }
}
