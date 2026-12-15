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

export function renderTimeline({execution, playbackState, selectedEventId, label = 'Virtual timeline'}) {
  const events = execution.events
  const maxMs = Math.max(1, events.at(-1)?.virtualMs ?? 1)
  const current = Math.min(playbackState.virtualMs, maxMs)
  const progress = (current / maxMs) * 100
  const markers = sampleMarkers(events, selectedEventId)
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
        ${markers.map(event => `<button class="timeline-marker ${eventTone(event.type)} ${event.eventId === selectedEventId ? 'selected' : ''}"
          style="left:${(event.virtualMs / maxMs) * 100}%" data-action="inspect-event" data-event-id="${event.eventId}"
          title="${escapeHtml(`${eventLabel(event.type)} · ${fmtMs(event.virtualMs)} · ${event.eventId}`)}"
          aria-label="${escapeHtml(`${eventLabel(event.type)} at ${fmtMs(event.virtualMs)}`)}"></button>`).join('')}
      </div>
    </div>
  </div>`
}
