import {LabWorkerClient} from './lab/worker-client.mjs'
import {POLICIES} from './lab/policies.mjs'
import {DEFAULT_CONFIG, defaultsForScenario, buildScenario} from './lab/scenario-builder.mjs'
import {playback} from '../lab/playback.mjs'
import {regressionSource} from '../lab/regression.mjs'
import {renderIncident, syncIncident} from './views/incident.mjs'
import {renderFutures, syncFutures} from './views/futures.mjs'
import {renderChallenges} from './views/challenges.mjs'
import {renderEvidence, reproductionCommand} from './views/evidence.mjs'
import {downloadText, copyText, stableFilePart, escapeHtml, fmtMs} from './ui/format.mjs'

const client = new LabWorkerClient()
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const root = document.querySelector('#app')

const state = {
  view: 'incident',
  config: {...DEFAULT_CONFIG},
  scenario: null,
  evidence: null,
  regression: null,
  challengeEvidence: null,
  challengeRegression: null,
  challengeSeed: 73,
  challengeCount: 8,
  loading: true,
  challengeLoading: false,
  error: null,
  selectedPolicy: 'fresh',
  playback: null,
  playbackState: null,
  selectedEventId: null,
  selectedOrderId: null,
  seeking: false,
  importStatus: null,
  runVersion: 0,
  challengeVersion: 0,
  frame: null,
  lastFrame: 0,
  accumulator: 0
}

function selectedCandidate(evidence = state.evidence) {
  return evidence?.candidates.find(c => c.policyId === state.selectedPolicy) ?? evidence?.candidates[0] ?? null
}

function playbackView() {
  return state.playback?.view(state.playbackState) ?? []
}

function selectedTrack() {
  return playbackView().find(t => t.policyId === state.selectedPolicy)
}

function visibleEvents() {
  const execution = selectedCandidate()?.execution
  const track = selectedTrack()
  return execution && track ? execution.events.slice(0, track.visibleCount) : []
}

function maxVirtualMs() {
  return selectedCandidate()?.execution.events.at(-1)?.virtualMs ?? 1
}

function eventById(id, evidence = state.evidence) {
  if (!id) return null
  return selectedCandidate(evidence)?.execution.events.find(e => e.eventId === id) ?? null
}

function defaultEvent(candidate) {
  if (!candidate) return null
  const ids = candidate.counterexample?.finding.eventIds ?? []
  if (ids.length) return ids.at(-1)
  return candidate.execution.events.find(e => e.type === 'TicketIssued')?.eventId ??
    candidate.execution.events.at(-2)?.eventId ?? null
}

function stopFrame() {
  if (state.frame !== null) cancelAnimationFrame(state.frame)
  state.frame = null
}

function pausePlayback() {
  stopFrame()
  if (state.playbackState?.playing) {
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'pause'})
  }
}

function setEvidence(evidence, regression, {play = false, preserveSelection = false} = {}) {
  pausePlayback()
  state.evidence = evidence
  state.regression = regression
  state.scenario = evidence.scenario
  state.challengeEvidence = null
  state.challengeRegression = null
  state.playback = playback(evidence.candidates.map(c => c.execution))
  if (!evidence.candidates.some(c => c.policyId === state.selectedPolicy)) state.selectedPolicy = evidence.candidates[0].policyId
  let current = state.playback.reduce(state.playback.initial, {type: 'select', policyId: state.selectedPolicy})
  current = state.playback.reduce(current, {type: 'seek', ms: maxVirtualMs()})
  state.playbackState = Object.freeze({...current, speed: 1})
  if (!preserveSelection) {
    state.selectedEventId = defaultEvent(selectedCandidate(evidence))
    state.selectedOrderId = null
  }
  if (play && !reducedMotion.matches) {
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: 0})
    state.playbackState = Object.freeze({...state.playbackState, speed: 1})
    state.selectedEventId = defaultEvent(selectedCandidate(evidence))
    startPlayback()
  }
}

function activateImportedEvidence(evidence) {
  state.config = {
    ...DEFAULT_CONFIG,
    scenario: evidence.scenario.id,
    seed: evidence.scenario.seed,
    confirmationMs: Math.min(3000, evidence.scenario.provider.ackMs + evidence.scenario.provider.processMs),
    timeoutMs: evidence.scenario.client.timeoutMs,
    lookupMs: evidence.scenario.provider.lookupMs,
    lost: evidence.scenario.faults.some(f => f.type === 'drop'),
    restart: evidence.scenario.faults.some(f => f.type === 'restart')
  }
  state.challengeSeed = evidence.challengeSeed ?? (evidence.challenges.length ? 73 : state.challengeSeed)
  state.challengeCount = evidence.challenges.length || state.challengeCount
  setEvidence(evidence, regressionSource(evidence), {play: false})
}

async function runExperiment({play = true} = {}) {
  const version = ++state.runVersion
  stopFrame()
  state.loading = true
  state.error = null
  render()
  let scenario
  try {
    scenario = buildScenario(state.config)
  } catch (error) {
    state.loading = false
    state.error = error.message
    render()
    return
  }
  try {
    const result = await client.run('compare', {scenario, policies: POLICIES, challengeSeed: null})
    if (version !== state.runVersion) return
    state.loading = false
    setEvidence(result.evidence, result.regression, {play})
    render()
  } catch (error) {
    if (version !== state.runVersion || /superseded|closed/i.test(error.message)) return
    state.loading = false
    state.error = error.message
    render()
  }
}

function syncActiveView() {
  if (!state.evidence || !state.playbackState) return
  const candidate = selectedCandidate()
  const track = selectedTrack()
  const view = {visibleEvents: visibleEvents()}
  if (state.view === 'incident') {
    syncIncident(root, {scenario: state.scenario, execution: candidate.execution, candidate,
      playbackState: state.playbackState, selectedEventId: state.selectedEventId,
      selectedOrderId: state.selectedOrderId, view, seeking: state.seeking})
  } else if (state.view === 'futures') {
    syncFutures(root, {evidence: state.evidence, selectedPolicy: state.selectedPolicy,
      playbackState: state.playbackState, selectedEventId: state.selectedEventId,
      allView: playbackView(), seeking: state.seeking})
  }
  const liveClock = root.querySelector('[data-live-clock]')
  if (liveClock) liveClock.textContent = fmtMs(Math.round(state.playbackState.virtualMs))
}

function playbackTick(now) {
  if (!state.playbackState?.playing) {
    state.frame = null
    return
  }
  if (!state.lastFrame) state.lastFrame = now
  const elapsed = Math.min(120, now - state.lastFrame)
  state.lastFrame = now
  state.accumulator += elapsed * state.playbackState.speed
  if (state.accumulator >= 16) {
    const step = Math.max(1, Math.floor(state.accumulator))
    state.accumulator -= step
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'advance', ms: step})
    syncActiveView()
    if (!state.playbackState.playing) {
      if (!state.selectedEventId) state.selectedEventId = defaultEvent(selectedCandidate())
      syncActiveView()
      state.frame = null
      return
    }
  }
  state.frame = requestAnimationFrame(playbackTick)
}

function startPlayback() {
  if (!state.playbackState) return
  if (state.playbackState.virtualMs >= maxVirtualMs()) {
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: 0})
  }
  state.playbackState = state.playback.reduce(state.playbackState, {type: 'play'})
  state.lastFrame = 0
  state.accumulator = 0
  stopFrame()
  state.frame = requestAnimationFrame(playbackTick)
  syncActiveView()
}

function setPlaybackAction(action, target) {
  if (!state.playback || !state.playbackState) return
  if (action === 'play') return startPlayback()
  if (action === 'pause') {
    pausePlayback()
    return syncActiveView()
  }
  if (action === 'restart') {
    pausePlayback()
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: 0})
    state.selectedEventId = null
    return syncActiveView()
  }
  if (action === 'end') {
    pausePlayback()
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: maxVirtualMs()})
    state.selectedEventId = defaultEvent(selectedCandidate())
    return syncActiveView()
  }
  if (action === 'step-back' || action === 'step-forward') {
    pausePlayback()
    const direction = action === 'step-back' ? -1 : 1
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'step', direction})
    const execution = selectedCandidate().execution
    state.selectedEventId = state.playbackState.clip >= 0 ? execution.events[state.playbackState.clip]?.eventId ?? null : null
    return syncActiveView()
  }
  if (action === 'inspect-event') {
    const id = target.dataset.eventId
    const event = eventById(id)
    if (!event) return
    pausePlayback()
    state.selectedEventId = id
    if (event.orderId) state.selectedOrderId = event.orderId
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'inspect', eventId: id})
    return syncActiveView()
  }
  if (action === 'select-policy') {
    const policyId = target.dataset.policy
    if (!state.evidence?.candidates.some(c => c.policyId === policyId)) return
    pausePlayback()
    state.selectedPolicy = policyId
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'select', policyId})
    state.selectedEventId = defaultEvent(selectedCandidate())
    render()
    return
  }
}

function headerMarkup() {
  const scenario = state.scenario ?? {id: state.config.scenario, seed: state.config.seed}
  const clock = state.playbackState ? Math.round(state.playbackState.virtualMs) : 0
  return `<header class="site-header">
    <a class="brand" href="#incident" data-action="select-view" data-view="incident" aria-label="CASCADE incident lab">
      <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
      <span><strong>CASCADE</strong><small>INCIDENT LABORATORY</small></span>
    </a>
    <div class="experiment-id"><span>EXPERIMENT</span><strong class="mono">${escapeHtml(scenario.id)}</strong><small class="mono">SEED ${scenario.seed}</small></div>
    <div class="header-clock"><span>VIRTUAL</span><strong class="mono" data-live-clock>${fmtMs(clock)}</strong></div>
    <nav class="primary-nav" aria-label="Primary">
      ${[
        ['incident', '01', 'Incident'],
        ['futures', '02', 'Futures'],
        ['challenges', '03', 'Challenges'],
        ['evidence', '04', 'Evidence']
      ].map(([id, index, label]) => `<button data-action="select-view" data-view="${id}" class="${state.view === id ? 'active' : ''}" ${!state.evidence && id !== 'incident' ? 'disabled' : ''}>
        <span>${index}</span>${label}</button>`).join('')}
    </nav>
    <div class="header-actions">
      ${state.loading || state.challengeLoading ? '<span class="working"><i></i>EXECUTING</span>' : ''}
      <button class="reset-button" data-action="reset" aria-label="Reset experiment">RESET</button>
    </div>
  </header>`
}

function bootMarkup() {
  return `<main class="boot-screen">
    <div class="boot-architecture" aria-hidden="true">
      <span class="boot-stage"></span><span class="boot-route"></span>
      <span class="boot-building office"></span><span class="boot-building bank"></span>
      <span class="boot-receipt one"></span><span class="boot-receipt two"></span>
    </div>
    <div class="boot-copy">
      <span class="eyebrow">CASCADE / INITIALIZING DETERMINISTIC LAB</span>
      <h1>The Last Ticket<span class="title-dot">.</span></h1>
      <p>One seat. One buyer. Two charges.<br><em>Find out where checkout went wrong.</em></p>
      <div class="boot-progress"><span></span></div>
      <small class="mono">VALIDATING SCENARIO · EXECUTING FOUR POLICIES · VERIFYING INVARIANTS</small>
    </div>
  </main>`
}

function renderBody() {
  if (!state.evidence) return bootMarkup()
  const candidate = selectedCandidate()
  const view = {visibleEvents: visibleEvents()}
  if (state.view === 'futures') {
    return renderFutures({evidence: state.evidence, scenario: state.scenario,
      playbackState: state.playbackState, selectedPolicy: state.selectedPolicy,
      selectedEventId: state.selectedEventId, allView: playbackView()})
  }
  if (state.view === 'challenges') {
    return renderChallenges({evidence: state.evidence, challengeEvidence: state.challengeEvidence,
      challengeSeed: state.challengeSeed, challengeCount: state.challengeCount, loading: state.challengeLoading})
  }
  if (state.view === 'evidence') {
    const evidence = state.challengeEvidence ?? state.evidence
    return renderEvidence({evidence, selectedPolicy: state.selectedPolicy, importStatus: state.importStatus,
      challengeSeed: evidence.challengeSeed ?? state.challengeSeed})
  }
  return renderIncident({config: state.config, scenario: state.scenario, evidence: state.evidence,
    candidate, execution: candidate.execution, playbackState: state.playbackState,
    selectedEventId: state.selectedEventId, selectedOrderId: state.selectedOrderId,
    selectedPolicy: state.selectedPolicy, view})
}

function render() {
  root.innerHTML = `<div class="app-shell">
    ${headerMarkup()}
    ${state.error ? `<div class="error-banner" role="alert"><strong>LAB ERROR</strong><span>${escapeHtml(state.error)}</span><button data-action="dismiss-error" aria-label="Dismiss error">×</button></div>` : ''}
    ${renderBody()}
    <footer class="site-footer">
      <span>CASCADE · deterministic incident simulation · no real payments</span>
      <span>Fixed reference policies · independent verifier · virtual milliseconds</span>
      <span class="mono">ENGINE ${escapeHtml(state.evidence?.engineVersion ?? '2.1.0')} / EVIDENCE ${state.evidence?.schemaVersion ?? '3'}</span>
    </footer>
  </div>`
}

function comparisonExport(evidence) {
  return {
    schemaVersion: evidence.schemaVersion,
    engineVersion: evidence.engineVersion,
    experiment: {
      scenario: evidence.scenario.id,
      seed: evidence.scenario.seed,
      buyerCount: evidence.scenario.buyerCount,
      seatCount: evidence.scenario.seatCount,
      lookupMs: evidence.scenario.provider.lookupMs
    },
    outcome: evidence.outcome,
    challengeSeed: evidence.challengeSeed,
    leaders: evidence.leaders,
    ranking: evidence.ranking,
    candidates: evidence.candidates.map(c => ({
      policyId: c.policyId,
      policy: c.execution.policy,
      status: c.verdict.status,
      digest: c.digest,
      metrics: c.verdict.metrics,
      failures: c.verdict.violations,
      challengeStatuses: c.challengeRuns.map(r => r.verdict.status)
    }))
  }
}

function activeEvidence() {
  return state.challengeEvidence ?? state.evidence
}

async function runChallenge() {
  if (!state.evidence) return
  const version = ++state.challengeVersion
  state.challengeLoading = true
  state.error = null
  render()
  try {
    const result = await client.run('compare', {
      scenario: state.evidence.scenario,
      policies: state.evidence.policies,
      challengeSeed: state.challengeSeed,
      challengeCount: state.challengeCount
    })
    if (version !== state.challengeVersion) return
    state.challengeEvidence = result.evidence
    state.challengeRegression = result.regression
    state.challengeLoading = false
    render()
  } catch (error) {
    if (version !== state.challengeVersion || /superseded|closed/i.test(error.message)) return
    state.challengeLoading = false
    state.error = error.message
    render()
  }
}

async function importEvidence(file) {
  if (!file) return
  if (file.size > 12 * 1024 * 1024) {
    state.importStatus = {type: 'error', message: 'Evidence file exceeds the 12 MB limit.'}
    return render()
  }
  state.importStatus = {type: 'working', message: 'Parsing and validating imported evidence…'}
  render()
  const version = ++state.runVersion
  try {
    const text = await file.text()
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Evidence must be a JSON object')
    const result = await client.run('replay', {evidence: parsed})
    if (version !== state.runVersion) return
    state.loading = false
    activateImportedEvidence(result.evidence)
    state.regression = result.regression
    if (result.evidence.challenges.length) {
      state.challengeEvidence = result.evidence
      state.challengeRegression = result.regression
    }
    state.importStatus = {type: 'success', message: `Replay verified · ${result.evidence.candidates.length} traces reproduced.`}
    state.view = 'evidence'
    render()
  } catch (error) {
    if (version !== state.runVersion) return
    state.importStatus = {type: 'error', message: `Import rejected: ${error.message}`}
    render()
  }
}

function resetExperiment() {
  state.runVersion++
  state.challengeVersion++
  client.cancel('Reset requested')
  pausePlayback()
  state.view = 'incident'
  state.config = {...DEFAULT_CONFIG}
  state.selectedPolicy = 'fresh'
  state.selectedEventId = null
  state.selectedOrderId = null
  state.challengeEvidence = null
  state.challengeRegression = null
  state.challengeSeed = 73
  state.challengeCount = 8
  state.importStatus = null
  state.error = null
  runExperiment({play: true})
}

root.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]')
  if (!target) return
  const action = target.dataset.action
  if (action === 'select-view') {
    event.preventDefault()
    state.view = target.dataset.view
    if (!['incident', 'futures'].includes(state.view)) pausePlayback()
    render()
    return
  }
  if (action === 'run-incident') return runExperiment({play: true})
  if (action === 'boundary') {
    state.config = {...state.config, scenario: 'last-ticket', confirmationMs: Number(target.dataset.ms),
      lost: false, restart: false, lookupMs: 0}
    return runExperiment({play: true})
  }
  if (action === 'reset') return resetExperiment()
  if (action === 'dismiss-error') {
    state.error = null
    return render()
  }
  if (action === 'new-challenge-seed') {
    state.challengeSeed = crypto.getRandomValues(new Uint32Array(1))[0]
    return render()
  }
  if (action === 'run-challenge') return runChallenge()
  if (action === 'use-challenge-evidence') {
    state.view = 'evidence'
    return render()
  }
  if (action === 'download-evidence') {
    const evidence = activeEvidence()
    return downloadText(`cascade-evidence-${stableFilePart(evidence.scenario.id)}-${evidence.scenario.seed}.json`,
      JSON.stringify(evidence, null, 2))
  }
  if (action === 'download-comparison') {
    const evidence = activeEvidence()
    return downloadText(`cascade-comparison-${stableFilePart(evidence.scenario.id)}-${evidence.scenario.seed}.json`,
      JSON.stringify(comparisonExport(evidence), null, 2))
  }
  if (action === 'download-regression') {
    const evidence = activeEvidence()
    const source = state.challengeEvidence ? state.challengeRegression : state.regression
    return downloadText(`cascade-${stableFilePart(evidence.scenario.id)}-${evidence.scenario.seed}.regression.mjs`,
      source ?? regressionSource(evidence), 'text/javascript')
  }
  if (action === 'copy-command') {
    const evidence = activeEvidence()
    const command = reproductionCommand(evidence, evidence.challengeSeed ?? state.challengeSeed)
    try {
      await copyText(command)
      state.importStatus = {type: 'success', message: 'Reproduction command copied.'}
    } catch {
      state.importStatus = {type: 'error', message: command}
    }
    return render()
  }
  setPlaybackAction(action, target)
})

root.addEventListener('input', event => {
  const target = event.target
  if (target.matches('[data-config]')) {
    const key = target.dataset.config
    state.config[key] = target.type === 'checkbox' ? target.checked : Number(target.value)
  }
  if (target.id === 'timeline-range') {
    if (!state.playbackState) return
    state.seeking = true
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: Number(target.value)})
    state.selectedEventId = null
    syncActiveView()
  }
  if (target.id === 'playback-speed' && state.playbackState) {
    state.playbackState = Object.freeze({...state.playbackState, speed: Number(target.value)})
  }
  if (target.id === 'challenge-seed') state.challengeSeed = Number(target.value)
  if (target.id === 'challenge-count') state.challengeCount = Number(target.value)
})

root.addEventListener('change', event => {
  const target = event.target
  if (target.id === 'scenario-select') {
    state.config = {...defaultsForScenario(target.value), seed: state.config.seed}
    return render()
  }
  if (target.id === 'order-select') {
    state.selectedOrderId = target.value || null
    state.selectedEventId = null
    state.playbackState = state.playback.reduce(state.playbackState,
      {type: 'select', orderId: state.selectedOrderId})
    return syncActiveView()
  }
  if (target.id === 'challenge-seed') state.challengeSeed = Number(target.value)
  if (target.id === 'challenge-count') state.challengeCount = Number(target.value)
  if (target.id === 'evidence-file') return importEvidence(target.files?.[0])
})

root.addEventListener('pointerdown', event => {
  if (event.target.id === 'timeline-range') state.seeking = true
})

window.addEventListener('pointerup', () => {
  if (!state.seeking) return
  state.seeking = false
  syncActiveView()
})

document.addEventListener('keydown', event => {
  const focused = event.target.closest?.('input, select, textarea, button, [contenteditable="true"]')
  if (focused) return
  const actionable = event.target.closest?.('[data-action]')
  if (actionable && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    actionable.click()
    return
  }
  if (!state.evidence || !['incident', 'futures'].includes(state.view)) return
  if (event.key === ' ') {
    event.preventDefault()
    return setPlaybackAction(state.playbackState?.playing ? 'pause' : 'play')
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    return setPlaybackAction('step-back')
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    return setPlaybackAction('step-forward')
  }
  if (event.key === 'Home') {
    event.preventDefault()
    return setPlaybackAction('restart')
  }
  if (event.key === 'End') {
    event.preventDefault()
    return setPlaybackAction('end')
  }
})

reducedMotion.addEventListener?.('change', () => {
  if (reducedMotion.matches && state.playbackState?.playing) pausePlayback()
})

render()
runExperiment({play: true})
