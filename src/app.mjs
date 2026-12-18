import {LabWorkerClient} from './lab/worker-client.mjs'
import {POLICIES} from './lab/policies.mjs'
import {DEFAULT_CONFIG, defaultsForScenario, buildScenario} from './lab/scenario-builder.mjs'
import {playback, visibleEventCount} from '../lab/playback.mjs'
import {regressionSource} from '../lab/regression.mjs'
import {renderIncident, syncIncident} from './views/incident.mjs'
import {renderFutures, syncFutures} from './views/futures.mjs'
import {renderChallenges} from './views/challenges.mjs'
import {renderEvidence} from './views/evidence.mjs'
import {renderFrontier} from './views/frontier.mjs'
import {renderSettingsDrawer} from './views/settings-drawer.mjs'
import {StageController} from './ui/stage.mjs'
import {downloadText, copyText, stableFilePart, escapeHtml, fmtMs} from './ui/format.mjs'
import {experimentIdentity} from '../lab/evidence-file.mjs'

const client = new LabWorkerClient()
const stage = new StageController()
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const root = document.querySelector('#app')

const storedTheme = localStorage.getItem('cascade-theme')
const initialTheme = ['light', 'dark'].includes(storedTheme) ? storedTheme : 'light'
const storedRenderer = localStorage.getItem('cascade-renderer')
document.documentElement.dataset.theme = initialTheme

const state = {
  view: 'incident',
  repairTab: 'futures',
  theme: initialTheme,
  renderer: storedRenderer === 'svg' ? 'svg' : 'auto',
  config: {...DEFAULT_CONFIG},
  lastRunConfig: {...DEFAULT_CONFIG},
  scenario: null,
  evidence: null,
  identity: null,
  regression: null,
  challengeEvidence: null,
  challengeIdentity: null,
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
  mode: 'theater',
  hasPlayed: false,
  drawerOpen: false,
  drawerReturnFocus: null,
  inspectorReturn: null,
  frontier: {
    current: null,
    previous: null,
    cache: new Map(),
    lookupMs: 0,
    customLookup: 700,
    objective: 'operational',
    latencyBudget: 2000,
    selectedPolicy: null,
    zoom: 'all',
    loading: false,
    error: null,
    version: 0
  },
  runVersion: 0,
  challengeVersion: 0,
  frame: null,
  lastFrame: 0,
  accumulator: 0
}

function canonicalConfig(config) {
  return JSON.stringify({...config}, Object.keys(config).sort())
}

function primaryActionLabel() {
  if (!state.hasPlayed) return 'play'
  return canonicalConfig(state.config) === canonicalConfig(state.lastRunConfig) ? 'replay' : 'run'
}

function routeForView(view) {
  if (view === 'incident' || view === 'simulate') return '#simulate'
  if (['futures', 'challenges', 'ai'].includes(view)) return `#repair/${view}`
  if (view === 'frontier' || view === 'compare') return '#compare'
  return '#report'
}

function applyHash() {
  const route = location.hash.replace(/^#/, '') || 'simulate'
  if (route === 'simulate') state.view = 'incident'
  else if (route === 'compare') state.view = 'frontier'
  else if (route === 'report') state.view = 'evidence'
  else if (route === 'repair/futures') { state.view = 'futures'; state.repairTab = 'futures' }
  else if (route === 'repair/challenges') { state.view = 'challenges'; state.repairTab = 'challenges' }
  else if (route === 'repair/ai') { state.view = 'ai'; state.repairTab = 'ai' }
  else if (route === 'futures') { state.view = 'futures'; state.repairTab = 'futures' }
  else if (route === 'challenges') { state.view = 'challenges'; state.repairTab = 'challenges' }
  else if (route === 'frontier') state.view = 'frontier'
  else if (route === 'evidence') state.view = 'evidence'
  else return false
  if (['futures', 'challenges', 'ai'].includes(state.view)) state.repairTab = state.view
  if (state.view !== 'incident') state.mode = 'laboratory'
  return true
}

function navigate(route) {
  if (route === 'repair') route = state.repairTab
  if (['repair/futures', 'repair/challenges', 'repair/ai'].includes(route)) {
    state.repairTab = route.split('/')[1]
    const next = `#${route}`
    if (location.hash === next) {
      applyHash()
      render()
    } else location.hash = next
  } else {
    const next = routeForView(route)
    if (location.hash === next) { applyHash(); render() }
    else location.hash = next
  }
}

function selectedCandidate(evidence = state.evidence) {
  return evidence?.candidates.find(c => c.policyId === state.selectedPolicy) ?? evidence?.candidates[0] ?? null
}

function playbackView() {
  return state.playback?.view(state.playbackState) ?? []
}

function visibleEvents() {
  const execution = selectedCandidate()?.execution
  return execution && state.playbackState ?
    execution.events.slice(0, visibleEventCount(execution.events, state.playbackState)) : []
}

function maxVirtualMs() {
  if (state.view === 'futures' && state.evidence)
    return Math.max(...state.evidence.candidates.map(c => c.execution.events.at(-1)?.virtualMs ?? 0))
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

async function setEvidence(evidence, regression, {play = false, preserveSelection = false, startAtEnd = true} = {}) {
  pausePlayback()
  state.evidence = evidence
  state.identity = await experimentIdentity(evidence)
  state.regression = regression
  state.scenario = evidence.scenario
  state.challengeEvidence = null
  state.challengeIdentity = null
  state.challengeRegression = null
  state.playback = playback(evidence.candidates.map(c => c.execution))
  if (!evidence.candidates.some(c => c.policyId === state.selectedPolicy)) state.selectedPolicy = evidence.candidates[0].policyId
  let current = state.playback.reduce(state.playback.initial, {type: 'select', policyId: state.selectedPolicy})
  current = state.playback.reduce(current, {type: 'seek', ms: startAtEnd ? maxVirtualMs() : 0})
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

async function activateImportedEvidence(evidence) {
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
  await setEvidence(evidence, regressionSource(evidence), {play: false, startAtEnd: false})
  state.hasPlayed = false
  state.lastRunConfig = {...state.config}
}

async function runExperiment({play = true, startAtEnd = true} = {}) {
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
    await setEvidence(result.evidence, result.regression, {play, startAtEnd})
    if (play) state.hasPlayed = true
    state.lastRunConfig = {...state.config}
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
  if (state.view === 'incident') {
    syncIncident(root, {scenario: state.scenario, execution: candidate.execution, candidate,
      playbackState: state.playbackState, selectedEventId: state.selectedEventId,
      selectedOrderId: state.selectedOrderId, view: {visibleEvents: visibleEvents()}, seeking: state.seeking, stage,
      theme: state.theme, renderer: state.renderer, hasPlayed: state.hasPlayed})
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
  if (state.accumulator >= 1) {
    const step = Math.floor(state.accumulator)
    state.accumulator -= step
    const end = maxVirtualMs()
    state.playbackState = state.playback.reduce(state.playbackState, state.playbackState.virtualMs + step >= end ?
      {type: 'seek', ms: end} : {type: 'advance', ms: step})
    if (!state.playbackState.playing) {
      if (!state.selectedEventId) state.selectedEventId = defaultEvent(selectedCandidate())
      syncActiveView()
      state.frame = null
      return
    }
    syncActiveView()
  }
  state.frame = requestAnimationFrame(playbackTick)
}

function mountStage() {
  const target = root.querySelector('[data-stage-root]')
  const candidate = selectedCandidate()
  if (!target || !candidate || !state.playbackState) return stage.dispose()
  stage.mount(target, {scenario: state.scenario, visibleEvents: visibleEvents(),
    playbackState: state.playbackState, selectedEventId: state.selectedEventId,
    selectedOrderId: state.selectedOrderId, theme: state.theme, renderer: state.renderer})
}

function startPlayback() {
  if (!state.playbackState) return
  if (state.playbackState.virtualMs >= maxVirtualMs()) {
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: 0})
    state.selectedEventId = null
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
  if (action === 'play') {
    if (!state.hasPlayed) {
      const restoreFocus = document.activeElement?.matches('.play-button')
      state.hasPlayed = true
      render()
      if (restoreFocus) root.querySelector('.play-button')?.focus({preventScroll: true})
    }
    return startPlayback()
  }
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
    const event = execution.events[state.playbackState.clip]
    state.selectedEventId = event?.eventId ?? null
    if (event?.orderId) state.selectedOrderId = event.orderId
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
    const fromInspector = target.closest?.('#inspector')
    syncActiveView()
    if (fromInspector) root.querySelector('#inspector .event-heading h3')?.focus()
    return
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
  const exhibit = state.view === 'ai'
  const repairActive = ['futures', 'challenges', 'ai'].includes(state.view)
  const active = route => route === 'simulate' ? state.view === 'incident' :
    route === 'repair' ? repairActive : route === 'compare' ? state.view === 'frontier' : state.view === 'evidence'
  return `<header class="site-header">
    <a class="brand" href="#simulate" data-action="select-route" data-route="simulate" aria-label="CASCADE simulate">
      <svg class="brand-mark" viewBox="0 0 44 32" aria-hidden="true"><path d="M2 4h33l7 8-7 7H2z"></path><path d="M2 19h26l7 7H2z"></path><path d="M29 4l6 7-6 6"></path></svg>
      <span><strong>CASCADE</strong></span>
    </a>
    ${exhibit ? '<div class="experiment-id"><span>EXPERIMENT</span><strong class="mono">Repair trial</strong><small class="mono">RECORDED</small></div><div class="header-clock"><span>EXECUTION</span><strong class="mono">Virtual time</strong></div>' :
      `<div class="experiment-id"><span>EXPERIMENT</span><strong class="mono">${escapeHtml(scenario.id)}</strong><small class="mono">SEED ${scenario.seed}</small></div>
      <div class="header-clock"><span>VIRTUAL</span><strong class="mono" data-live-clock>${fmtMs(clock)}</strong></div>`}
    <nav class="primary-nav" aria-label="Primary">
      ${[
        ['simulate', 'Simulate'],
        ['repair', 'Repair'],
        ['compare', 'Compare'],
        ['report', 'Report']
      ].map(([route, label]) => `<button data-action="select-route" data-route="${route}" class="${active(route) ? 'active' : ''}" ${!state.evidence && route !== 'simulate' ? 'disabled' : ''}>${label}</button>`).join('')}
    </nav>
    <div class="header-actions">
      ${exhibit ? '' : `<div class="mode-toggle" role="group" aria-label="Presentation mode">
        <button data-action="set-mode" data-mode="theater" class="${state.mode === 'theater' ? 'active' : ''}">THEATER</button>
        <button data-action="set-mode" data-mode="laboratory" class="${state.mode === 'laboratory' ? 'active' : ''}">LAB</button>
      </div>`}
      ${!exhibit && (state.loading || state.challengeLoading || state.frontier.loading) ? '<span class="working"><i></i>EXECUTING</span>' : ''}
      <button class="header-icon" data-action="toggle-theme" aria-label="Switch to ${state.theme === 'light' ? 'dark' : 'light'} theme" aria-pressed="${state.theme === 'dark'}">
        ${state.theme === 'light' ? '◐' : '☀'}</button>
      ${exhibit ? '' : `<button class="header-icon" data-action="open-drawer" aria-label="Open experiment settings" aria-haspopup="dialog">⚙</button>
      <button class="reset-button" data-action="reset" aria-label="Reset experiment">RESET</button>`}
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
      <p>One seat. One buyer. A ${fmtMs(state.config.timeoutMs)} timeout.<br><em>Find out where checkout went wrong.</em></p>
      <div class="boot-progress"><span></span></div>
      <small class="mono">VALIDATING SCENARIO · EXECUTING FOUR POLICIES · VERIFYING INVARIANTS</small>
    </div>
  </main>`
}

function renderBody() {
  if (!state.evidence) return bootMarkup()
  const candidate = selectedCandidate()
  const repairTabs = `<div class="repair-tabs" aria-label="Repair tools">
    <button data-action="select-route" data-route="repair/futures" class="${state.view === 'futures' ? 'active' : ''}">Policy comparison</button>
    <button data-action="select-route" data-route="repair/challenges" class="${state.view === 'challenges' ? 'active' : ''}">Challenges</button>
    <button data-action="select-route" data-route="repair/ai" class="${state.view === 'ai' ? 'active' : ''}">AI Repair</button>
  </div>`
  if (state.view === 'ai') return `${repairTabs}<cascade-ai-repair><p role="status">Opening the repair exhibit…</p></cascade-ai-repair>`
  if (state.view === 'futures') {
    return `${repairTabs}${renderFutures({evidence: state.evidence, scenario: state.scenario,
      playbackState: state.playbackState, selectedPolicy: state.selectedPolicy,
      selectedEventId: state.selectedEventId, allView: playbackView()})}`
  }
  if (state.view === 'challenges') {
    return `${repairTabs}${renderChallenges({evidence: state.evidence, challengeEvidence: state.challengeEvidence,
      challengeSeed: state.challengeSeed, challengeCount: state.challengeCount, loading: state.challengeLoading})
      }`
  }
  if (state.view === 'frontier') {
    return renderFrontier({benchmark: state.frontier.current, previous: state.frontier.previous,
      lookupMs: state.frontier.lookupMs, customLookup: state.frontier.customLookup,
      loading: state.frontier.loading, error: state.frontier.error,
      objective: state.frontier.objective, latencyBudget: state.frontier.latencyBudget,
      selectedPolicy: state.frontier.selectedPolicy, zoom: state.frontier.zoom})
  }
  if (state.view === 'evidence') {
    const evidence = state.challengeEvidence ?? state.evidence
    return renderEvidence({evidence, identity: state.challengeEvidence ? state.challengeIdentity : state.identity,
      selectedPolicy: state.selectedPolicy, importStatus: state.importStatus,
      challengeSeed: evidence.challengeSeed ?? state.challengeSeed})
  }
  return renderIncident({config: state.config, scenario: state.scenario, evidence: state.evidence,
    candidate, execution: candidate.execution, playbackState: state.playbackState,
    selectedEventId: state.selectedEventId, selectedOrderId: state.selectedOrderId,
    selectedPolicy: state.selectedPolicy, mode: state.mode,
    primaryAction: primaryActionLabel(), drawerOpen: state.drawerOpen, hasPlayed: state.hasPlayed,
    renderer: state.renderer, runVersion: state.runVersion, loading: state.loading})
}

function render() {
  const template = document.createElement('template')
  template.innerHTML = `<div class="app-shell">
    ${headerMarkup()}
    ${state.error ? `<div class="error-banner" role="alert"><strong>LAB ERROR</strong><span>${escapeHtml(state.error)}</span><button data-action="dismiss-error" aria-label="Dismiss error">×</button></div>` : ''}
    ${renderBody()}
    ${renderSettingsDrawer({open: state.drawerOpen, config: state.config})}
    <footer class="site-footer">
      <span>CASCADE · deterministic incident simulation · no real payments</span>
      <span>Fixed reference policies · independent verifier · virtual milliseconds</span>
      <span class="mono">ENGINE ${escapeHtml(state.evidence?.engineVersion ?? '2.1.0')} / EVIDENCE ${state.evidence?.schemaVersion ?? '4'}</span>
    </footer>
  </div>`
  const oldStage = root.querySelector('[data-stage-root]')
  const newStage = template.content.querySelector('[data-stage-root]')
  if (oldStage && newStage) {
    const anchor = oldStage.closest('.incident-stage-grid').style.getPropertyValue('--receipt-anchor')
    newStage.closest('.incident-stage-grid').style.setProperty('--receipt-anchor', anchor)
    newStage.replaceWith(oldStage)
  }
  const oldRepair = root.querySelector('cascade-ai-repair')
  const newRepair = template.content.querySelector('cascade-ai-repair')
  if (oldRepair && newRepair) newRepair.replaceWith(oldRepair)
  root.replaceChildren(template.content)
  if (newRepair && !oldRepair) {
    import('./views/ai-repair.mjs').catch(() => {
      newRepair.textContent = 'Could not open AI Repair. Reload to try again.'
    })
  }
  mountStage()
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
      taskDigest: c.taskDigest ?? null,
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
    state.challengeIdentity = await experimentIdentity(result.evidence)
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

async function runFrontier(lookupMs, {force = false} = {}) {
  const frontier = state.frontier
  if (!Number.isSafeInteger(lookupMs) || lookupMs < 0 || lookupMs > 3000) {
    frontier.error = 'Lookup latency must be an integer from 0 to 3000 ms.'
    return render()
  }
  frontier.lookupMs = lookupMs
  frontier.customLookup = lookupMs
  if (!force && frontier.cache.has(lookupMs)) {
    if (frontier.current && frontier.current !== frontier.cache.get(lookupMs)) frontier.previous = frontier.current
    frontier.current = frontier.cache.get(lookupMs)
    frontier.error = null
    frontier.loading = false
    const environment = frontier.current.environments[0]
    const ids = new Set(environment.candidates.map(candidate => candidate.policyId))
    if (!ids.has(frontier.selectedPolicy)) frontier.selectedPolicy = environment.leaders[0] ?? null
    return render()
  }
  const version = ++frontier.version
  frontier.loading = true
  frontier.error = null
  render()
  try {
    const result = await client.run('benchmark', {settings: {lookupEnvironments: [lookupMs]}})
    if (version !== frontier.version) return
    frontier.previous = frontier.current
    frontier.current = result.benchmark
    frontier.cache.set(lookupMs, result.benchmark)
    const environment = result.benchmark.environments[0]
    const ids = new Set(environment.candidates.map(candidate => candidate.policyId))
    if (!ids.has(frontier.selectedPolicy)) frontier.selectedPolicy = environment.leaders[0] ?? null
    frontier.loading = false
    render()
  } catch (error) {
    if (version !== frontier.version || /superseded|closed/i.test(error.message)) return
    frontier.loading = false
    frontier.error = error.message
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
    await activateImportedEvidence(result.evidence)
    state.regression = result.regression
    if (result.evidence.challenges.length) {
      state.challengeEvidence = result.evidence
      state.challengeIdentity = state.identity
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
  state.challengeIdentity = null
  state.challengeRegression = null
  state.challengeSeed = 73
  state.challengeCount = 8
  state.importStatus = null
  state.error = null
  runExperiment({play: true})
}

function restoreDrawerFocus() {
  const remembered = state.drawerReturnFocus
  const target = remembered?.dataset?.action === 'open-drawer' ?
    root.querySelector('[data-action="open-drawer"]') : remembered
  target?.focus?.({preventScroll: true})
  state.drawerReturnFocus = null
}

root.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]')
  if (!target) return
  const action = target.dataset.action
  if (action === 'select-route') {
    event.preventDefault()
    navigate(target.dataset.route)
    return
  }
  if (action === 'select-view') {
    event.preventDefault()
    state.view = target.dataset.view
    if (state.view !== 'incident') state.mode = 'laboratory'
    if (!['incident', 'futures'].includes(state.view)) pausePlayback()
    render()
    if (state.view === 'frontier' && !state.frontier.current && !state.frontier.loading)
      runFrontier(state.frontier.lookupMs)
    return
  }
  if (action === 'set-mode') {
    state.mode = target.dataset.mode
    if (state.mode === 'theater' && state.view !== 'incident') state.view = 'incident'
    return render()
  }
  if (action === 'toggle-theme') {
    state.theme = state.theme === 'light' ? 'dark' : 'light'
    document.documentElement.dataset.theme = state.theme
    localStorage.setItem('cascade-theme', state.theme)
    return render()
  }
  if (action === 'toggle-renderer') {
    state.renderer = state.renderer === 'svg' ? 'auto' : 'svg'
    localStorage.setItem('cascade-renderer', state.renderer)
    render()
    requestAnimationFrame(() => root.querySelector('[data-action="toggle-renderer"]')?.focus?.({preventScroll: true}))
    return
  }
  if (action === 'stage-reset') return stage.resetView()
  if (action === 'stage-rotate') return stage.rotateView(Number(target.dataset.delta))
  if (action === 'seek-event') {
    const event = eventById(target.dataset.eventId)
    if (!event) return
    pausePlayback()
    state.hasPlayed = true
    state.selectedEventId = event.eventId
    state.playbackState = state.playback.reduce(state.playbackState,
      {type: 'inspect', eventId: event.eventId})
    return syncActiveView()
  }
  if (action === 'compare-policy') {
    const policyId = target.dataset.policy
    if (!state.evidence?.candidates.some(candidate => candidate.policyId === policyId)) return
    pausePlayback()
    state.selectedPolicy = policyId
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'select', policyId})
    state.selectedEventId = defaultEvent(selectedCandidate())
    return render()
  }
  if (action === 'back-to-stage') {
    state.mode = 'theater'
    render()
    const origin = state.inspectorReturn
    state.inspectorReturn = null
    requestAnimationFrame(() => {
      const receipt = origin?.receipt && [...root.querySelectorAll('.receipt-button')]
        .find(button => button.dataset.eventId === origin.eventId)
      const why = root.querySelector('.see-why:not(:disabled)')
      const button = receipt || (origin && why) || root.querySelector('.primary-action')
      button?.focus()
    })
    return
  }
  if (action === 'open-drawer') {
    state.drawerReturnFocus = document.activeElement
    state.drawerOpen = true
    render()
    root.querySelector('#drawer-confirmationMs')?.focus({preventScroll: true})
    return
  }
  if (action === 'close-drawer') {
    state.drawerOpen = false
    render()
    restoreDrawerFocus()
    return
  }
  if (action === 'run-incident') {
    if (primaryActionLabel() === 'run') return runExperiment({play: true})
    state.hasPlayed = true
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: 0})
    state.selectedEventId = null
    render()
    startPlayback()
    root.querySelector('.primary-action')?.focus({preventScroll: true})
    return
  }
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
  if (action === 'frontier-lookup') return runFrontier(Number(target.dataset.ms))
  if (action === 'frontier-custom-lookup') {
    const input = root.querySelector('#frontier-custom-lookup')
    return runFrontier(Number(input?.value))
  }
  if (action === 'frontier-retry') return runFrontier(state.frontier.lookupMs, {force: true})
  if (action === 'frontier-objective') {
    state.frontier.objective = target.dataset.objective
    return render()
  }
  if (action === 'frontier-zoom') {
    state.frontier.zoom = target.dataset.zoom
    return render()
  }
  if (action === 'select-frontier-candidate') {
    state.frontier.selectedPolicy = target.dataset.policy
    return render()
  }
  if (action === 'download-frontier') {
    if (!state.frontier.current) return
    return downloadText('cascade-policy-benchmark.json', JSON.stringify(state.frontier.current, null, 2))
  }
  if (action === 'use-challenge-evidence') {
    state.view = 'evidence'
    return render()
  }
  if (action === 'download-evidence') {
    const evidence = activeEvidence()
    const identity = state.challengeEvidence ? state.challengeIdentity : state.identity
    return downloadText(identity.filename, JSON.stringify(evidence, null, 2))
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
    const identity = state.challengeEvidence ? state.challengeIdentity : state.identity
    const command = identity.command
    try {
      await copyText(command)
      state.importStatus = {type: 'success', message: 'Reproduction command copied.'}
    } catch {
      state.importStatus = {type: 'error', message: command}
    }
    return render()
  }
  if (action === 'inspect-event' && target.dataset.revealInspector === 'true') {
    state.inspectorReturn = {receipt: target.matches('.receipt-button'), eventId: target.dataset.eventId}
    setPlaybackAction('inspect-event', target)
    state.mode = 'laboratory'
    render()
    requestAnimationFrame(() => root.querySelector('#inspector-slot .event-heading h3')?.focus?.())
    return
  }
  setPlaybackAction(action, target)
})

root.addEventListener('input', event => {
  const target = event.target
  if (target.matches('[data-drawer-config]') && target.dataset.drawerConfig !== 'scenario') {
    const key = target.dataset.drawerConfig
    state.config[key] = target.type === 'checkbox' ? target.checked : Number(target.value)
  }
  if (target.matches('[data-config]')) {
    const key = target.dataset.config
    state.config[key] = target.type === 'checkbox' ? target.checked : Number(target.value)
  }
  if (target.id === 'timeline-range') {
    if (!state.playbackState) return
    pausePlayback()
    state.playbackState = state.playback.reduce(state.playbackState, {type: 'seek', ms: Number(target.value)})
    state.selectedEventId = null
    syncActiveView()
  }
  if (target.id === 'playback-speed' && state.playbackState) {
    state.playbackState = Object.freeze({...state.playbackState, speed: Number(target.value)})
  }
  if (target.id === 'challenge-seed') state.challengeSeed = Number(target.value)
  if (target.id === 'challenge-count') state.challengeCount = Number(target.value)
  if (target.id === 'frontier-custom-lookup') state.frontier.customLookup = Number(target.value)
  if (target.id === 'frontier-budget') state.frontier.latencyBudget = Number(target.value)
})

root.addEventListener('change', event => {
  const target = event.target
  if (target.id === 'drawer-scenario') {
    state.config = {...defaultsForScenario(target.value), seed: state.config.seed}
    return render()
  }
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
  if (target.id === 'policy-select') {
    if (!state.evidence?.candidates.some(c => c.policyId === target.value)) return
    pausePlayback()
    state.selectedPolicy = target.value
    state.playbackState = state.playback.reduce(state.playbackState,
      {type: 'select', policyId: state.selectedPolicy})
    state.selectedEventId = defaultEvent(selectedCandidate())
    return render()
  }
  if (target.id === 'challenge-seed') state.challengeSeed = Number(target.value)
  if (target.id === 'challenge-count') state.challengeCount = Number(target.value)
  if (target.id === 'frontier-budget') return render()
  if (target.id === 'evidence-file') return importEvidence(target.files?.[0])
})

root.addEventListener('submit', event => {
  if (event.target.id !== 'settings-form') return
  event.preventDefault()
  state.drawerOpen = false
  render()
  runExperiment({play: true})
})

root.addEventListener('pointerdown', event => {
  if (event.target.id === 'timeline-range') state.seeking = true
})

function finishSeek() {
  if (!state.seeking) return
  state.seeking = false
  syncActiveView()
}
window.addEventListener('pointerup', finishSeek)
window.addEventListener('pointercancel', finishSeek)

root.addEventListener('stage-fallback', () => {
  state.renderer = 'svg'
  localStorage.setItem('cascade-renderer', 'svg')
  const toggle = root.querySelector('[data-action="toggle-renderer"]')
  if (toggle) {
    toggle.textContent = 'Use 3D'
    toggle.setAttribute('aria-pressed', 'true')
  }
})

document.addEventListener('keydown', event => {
  if (state.drawerOpen) {
    if (event.key === 'Escape') {
      event.preventDefault()
      state.drawerOpen = false
      render()
      restoreDrawerFocus()
      return
    }
    if (event.key === 'Tab') {
      const drawer = root.querySelector('#settings-drawer')
      const focusable = drawer ? [...drawer.querySelectorAll('button, input, select, [tabindex]:not([tabindex="-1"])')]
        .filter(element => !element.disabled) : []
      if (focusable.length) {
        const first = focusable[0], last = focusable.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
  }
  const focused = event.target.closest?.('input, select, textarea, button, [contenteditable="true"]')
  if (focused) return
  const actionable = event.target.closest?.('[data-action]')
  if (actionable && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    if (typeof actionable.click === 'function') actionable.click()
    else actionable.dispatchEvent(new MouseEvent('click', {bubbles: true}))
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
  if (reducedMotion.matches && state.playbackState?.playing) {
    pausePlayback()
    syncActiveView()
  }
})

window.addEventListener('hashchange', () => {
  if (applyHash()) {
    if (!['incident', 'futures'].includes(state.view)) pausePlayback()
    render()
    if (state.view === 'frontier' && !state.frontier.current && !state.frontier.loading)
      runFrontier(state.frontier.lookupMs)
  }
})

if (!applyHash()) history.replaceState(null, '', '#simulate')
render()
runExperiment({play: false, startAtEnd: false})
