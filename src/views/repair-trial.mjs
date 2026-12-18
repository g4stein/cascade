import {escapeHtml as esc, eventLabel, fmtMs, fmtNumber as num} from '../ui/format.mjs'
import {
  deadlineExplanation,
  qualificationMessage,
  selectShortcutCases,
  summarizeCaseRun,
  traceFaultNarrative,
  tradeoffMessage,
  trialFindings
} from './repair-evidence.mjs'

const categories = [
  ['fixed', 'Fixed', '+'], ['newlyBroken', 'Newly broken', '!'],
  ['unchangedPassing', 'Passed both', '✓'], ['unchangedFailing', 'Failed both', '×'], ['withSkip', 'Skipped', '–']
]
const allFailed = ['every', 'Every legal behavior failed', '◆']
export const suiteLabel = id => ({'original-primary': 'Original primary', 'selected-counterexample': 'Selected counterexample',
  'historical-73': 'Seed 73', 'historical-benchmark-0': 'Benchmark · 0 ms lookup',
  'historical-benchmark-700': 'Benchmark · 700 ms lookup', targeted: 'Targeted cases',
  fresh: 'Earlier sampled trial', unseen: 'Unseen trial'})[id] ?? id
const referenceLabels = {fresh: 'Fresh Key', extended: 'Extended Timeout', stable: 'Stable Idempotency', reconcile: 'Reconciliation'}
const signed = value => `${value > 0 ? '+' : ''}${num(value)}`

function comparison(result, references, record) {
  return `<p class="ar-note">Each distinct behavior runs once. Strict qualification requires a passing primary and every case to pass.
    Qualified behaviors rank by completion, operations per completion, pooled virtual p95, then complexity; ties share rank.</p>
    <table class="ar-table"><caption class="sr-only">Distinct legal behaviors</caption><thead><tr>
      <th scope="col">Behavior</th><th scope="col">Primary / cases</th><th scope="col">Ops</th><th scope="col">p95</th><th scope="col">Rank</th></tr></thead><tbody>
    ${result.candidates.map(candidate => {
      const names = Object.entries(references).filter(([, behavior]) => behavior === candidate.behavior).map(([ref]) => referenceLabels[ref])
      if (candidate.behavior === record.first.behavior) names.push('Original AI')
      if (candidate.behavior === record.revision.behavior) names.push('Revised AI')
      const {metrics} = candidate
      return `<tr><th scope="row"><code>${esc(candidate.behavior)}</code><small>${names.join(' · ')}</small></th>
      <td>${esc(candidate.primary)}${metrics.attempted ? ` / ${metrics.passed}/${metrics.attempted}${metrics.skipped ? ` (${metrics.skipped} skipped)` : ''}` : ''}</td>
      <td>${metrics.attempted ? num(metrics.operations) : '—'}</td><td>${fmtMs(metrics.virtualP95Ms)}</td>
      <td>${candidate.qualified ? num(candidate.rank) : '—'}</td></tr>`
    }).join('')}</tbody></table>`
}

function describeFault(fault) {
  if (fault.type === 'drop') return `Dropped acknowledgment · attempt ${fault.attempt}`
  if (fault.type === 'restart') return `Worker restart at ${fmtMs(fault.atMs)}`
  if (fault.type === 'duplicate') return `Duplicate acknowledgment after ${fmtMs(fault.delayMs)} · attempt ${fault.attempt}`
  if (fault.type === 'delay') return `Acknowledgment delayed ${fmtMs(fault.delayMs)} · attempt ${fault.attempt}`
  if (fault.type === 'unavailable') return `Provider unavailable ${fmtMs(fault.atMs)}–${fmtMs(fault.endMs)}`
  return 'Payment declined'
}

function findingMarkup(summary) {
  if (!summary.findings.length) return '<p class="ar-clear-note">No verifier violations recorded for this run.</p>'
  return summary.findings.map(finding => `<p class="ar-finding"><strong>${esc(finding.check)}</strong> · ${esc(finding.explanation)}
    ${finding.eventIds.map(id => `<button type="button" class="ar-cite-btn" data-cite-event="${esc(id)}" aria-label="Highlight cited event ${esc(id)}">${esc(id)}</button>`).join('')}</p>`).join('')
}

function traceMarkup(summary) {
  const citedBy = new Map()
  for (const finding of summary.findings) for (const id of finding.eventIds ?? []) {
    if (!citedBy.has(id)) citedBy.set(id, [])
    citedBy.get(id).push(finding.check)
  }
  const scrollHint = summary.run.events.length > 12
    ? `<p class="ar-note ar-trace-scroll">Scroll the causal list to inspect all ${summary.run.events.length} events.</p>` : ''
  return `${scrollHint}<ol class="ar-case-events" aria-label="Causal events">${summary.run.events.map(event => {
    const cited = citedBy.get(event.eventId) ?? []
    const relative = event.virtualMs - summary.arrival
    const relativeVisual = relative > 0 ? `+${fmtMs(relative)}` : relative < 0 ? `−${fmtMs(-relative)}` : '0 ms'
    const relativeSpoken = relative < 0 ? `${fmtMs(-relative)} before arrival` : `${fmtMs(relative)} after arrival`
    return `<li class="${cited.length ? 'is-cited' : ''}" data-event-row="${event.eventId}">
      <button type="button" data-cite-event="${event.eventId}" aria-pressed="false"
        aria-label="${esc(eventLabel(event.type))} at ${fmtMs(event.virtualMs)} absolute, ${relativeSpoken}, event ${event.eventId}${cited.length ? `, cited by ${esc(cited.join(', '))}` : ''}">
        <span class="ar-event-mark" aria-hidden="true">${cited.length ? '◆' : '·'}</span>
        <span class="ar-event-time"><strong>${fmtMs(event.virtualMs)}</strong><small>abs · ${relativeVisual} rel</small></span>
        <span class="ar-event-body"><strong>${esc(eventLabel(event.type))}${event.chargeId ? ` · ${esc(event.chargeId)}` : ''}</strong>
          <small>${esc(event.eventId)}${event.parentEventId ? ` ← ${esc(event.parentEventId)}` : ''}${cited.length ? ` · cited by ${esc(cited.join(', '))}` : ''}</small></span>
      </button></li>`
  }).join('')}</ol>`
}

function faultMarkup(scenario, run) {
  const narrative = traceFaultNarrative(scenario, run)
  const items = [...narrative.declared, ...narrative.observed]
  if (!items.length) return '<p class="ar-note">No timeout, lost response, lookup loss, restart or retry-exhaustion event appears in this trace.</p>'
  return `<ul class="ar-fault-list">${items.map(item => `<li class="${item.kind === 'input' ? 'is-input' : 'is-observed'}">
    ${item.kind === 'input' ? '<span class="ar-fault-declared">Injected</span> ' : ''}${esc(item.text)}</li>`).join('')}</ul>`
}

function inspectedCase(result, badge, runView, viewMode) {
  const {scenario} = result
  const before = summarizeCaseRun(result.before, scenario)
  const after = summarizeCaseRun(result.after, scenario)
  const lead = after
  const chosen = runView === 'before' ? before : after
  const latencyText = chosen.latencies.length
    ? `${chosen.latencies.map(fmtMs).join(', ')} to ticket`
    : chosen.ticket ? `${fmtMs(chosen.elapsedMs)} elapsed to ticket` : 'No ticket'
  const backLabel = viewMode === 'list' ? 'Back to case list' : 'Back to case matrix'
  const ticketText = lead.ticket ? fmtMs(lead.ticket.virtualMs) : 'No ticket'
  const elapsedText = lead.elapsedMs !== null ? fmtMs(lead.elapsedMs) : '—'
  const operationsText = lead.operations !== null ? num(lead.operations) : '—'
  return `<div class="ar-case-inspector">
    <button type="button" class="ar-back-cases" data-back-to-cases>← <span data-back-label>${backLabel}</span></button>
    <div class="ar-case-top">
      <p class="ar-kicker">${esc(badge)}</p>
      <h3 tabindex="-1">${esc(result.caseId)}</h3>
      <p class="ar-case-sub">${scenario.faults.length ? scenario.faults.map(describeFault).map(esc).join(' · ') : 'No injected fault'}</p>
    </div>
    <div class="ar-case-columns">
      <div class="ar-case-facts">
        <div class="ar-case-verdict" data-tone="${esc(lead.tone)}">
          <div><span class="ar-kicker">Revised verdict</span><strong>${esc(lead.verdict)}</strong></div>
          <div class="ar-case-margin"><span>${esc(lead.marginLabel)}</span><strong>${esc(lead.marginValue)}</strong></div>
        </div>
        <section class="ar-case-measures" aria-label="Measured timing and operations">
          <h4>Absolute virtual time</h4>
          <dl>
            <div><dt>Arrival</dt><dd>${fmtMs(lead.arrival)}</dd></div>
            <div><dt>Ticket issued</dt><dd>${ticketText}</dd></div>
            <div><dt>Deadline instant</dt><dd>${fmtMs(lead.deadlineAt)}</dd></div>
          </dl>
          <h4>Arrival-relative</h4>
          <dl>
            <div><dt>Deadline budget</dt><dd>${fmtMs(lead.budget)}</dd></div>
            <div><dt>Elapsed latency</dt><dd>${elapsedText}</dd></div>
            <div><dt>Provider operations</dt><dd>${operationsText}</dd></div>
          </dl>
          <p class="ar-case-equation">${esc(deadlineExplanation(lead))}</p>
        </section>
        <section class="ar-case-faults" aria-label="Fault sequence">
          <h4>Fault sequence from the selected trace</h4>
          ${faultMarkup(scenario, chosen.run)}
        </section>
      </div>
      <section class="ar-case-compare" aria-label="Original and revised runs">
        <h4>Original vs revised</h4>
        <div class="ar-run-tabs" role="group" aria-label="Causal trace version">
          <button type="button" data-case-run="before" aria-pressed="${runView === 'before'}">Original · ${esc(before.verdict)}</button>
          <button type="button" data-case-run="after" aria-pressed="${runView === 'after'}">Revised · ${esc(after.verdict)}</button>
        </div>
        <div class="ar-run-summary">
          <p><strong>${chosen === before ? 'Original' : 'Revised'} · ${esc(chosen.status)}</strong> · ${latencyText} · ${num(chosen.operations)} ops</p>
          ${findingMarkup(chosen)}
        </div>
        ${traceMarkup(chosen)}
      </section>
    </div>
    <details class="ar-tech-evidence">
      <summary>Technical evidence · fingerprints and hashes</summary>
      <dl>
        <div><dt>Original trace SHA-256</dt><dd>${esc(result.before.row.digest)}</dd></div>
        <div><dt>Original scheduler SHA-256</dt><dd>${esc(result.before.row.taskDigest)}</dd></div>
        <div><dt>Revised trace SHA-256</dt><dd>${esc(result.after.row.digest)}</dd></div>
        <div><dt>Revised scheduler SHA-256</dt><dd>${esc(result.after.row.taskDigest)}</dd></div>
        <div><dt>Scenario input</dt><dd>${esc(scenario.id)} · seed ${num(scenario.seed)} · lookup ${scenario.provider.lookup ? fmtMs(scenario.provider.lookupMs) : 'unsupported'}</dd></div>
      </dl>
    </details>
  </div>`
}

function emptyDetail(groups, cases) {
  const legend = categories.filter(([id]) => id !== 'withSkip' || groups.get(id).size)
  return `<div class="ar-case-empty">
    <p class="ar-kicker">Case evidence</p>
    <h3>Select a case</h3>
    <p>Choose a matrix cell, switch to the list on narrow screens, or start with a verified shortcut.</p>
    <ul class="ar-legend-list" aria-label="Case status legend">
      ${legend.map(([id, label, symbol]) => `<li><b data-kind="${id}" aria-hidden="true">${symbol}</b><span>${label} · ${num(groups.get(id)?.size ?? cases.length)}</span></li>`).join('')}
      <li><b data-kind="every" aria-hidden="true">◆</b><span>Every legal behavior failed · ${num(groups.get('every').size)}</span></li>
    </ul>
  </div>`
}

export function mountTrial(root, {data, getSuite, inspect, cancelCase}) {
  let active = true
  let selected = -1
  let focusIndex = 0
  let filter = 'all'
  let compareVersion = 0
  let viewMode = matchMedia('(max-width: 480px)').matches ? 'list' : 'grid'
  let changesRevealed = false
  let mobileDetail = false
  let runView = 'after'
  let currentInspected = null
  let currentBadge = ''
  root.innerHTML = '<p class="ar-loading" role="status">Replaying the saved unseen workload locally…</p>'
  getSuite('unseen').then(result => {
    if (!active) return
    const {paired, cases} = result
    const before = paired.original.metrics
    const after = paired.revised.metrics
    const findings = trialFindings(paired)
    const shortcuts = selectShortcutCases(paired, cases)
    const groups = new Map(categories.map(([id]) => [id, new Set(paired.transitions[id].map(item => item.caseId ?? item))]))
    groups.set('every', new Set(paired.everyBehaviorFails))
    const categoryFor = id => categories.find(([key]) => groups.get(key).has(id))
    const caseIndex = new Map(cases.map((item, index) => [item.caseId, index]))
    const findingItems = [
      {label: 'Cases fixed', value: num(findings.fixed), detail: `${num(findings.beforePassed)} → ${num(findings.afterPassed)} passed`, tone: 'is-good'},
      {label: 'Newly broken', value: num(findings.newlyBroken), detail: findings.newlyBroken ? 'Previously passing cases regressed' : 'No passing case regressed', tone: findings.newlyBroken ? 'is-warning' : ''},
      {label: 'Remaining failures', value: num(findings.remainingFailures), detail: `${num(findings.afterDeadlineFailures)} deadline failures remain`, tone: 'is-warning'},
      {label: 'Additional provider ops', value: `${findings.operationDelta >= 0 ? '+' : ''}${num(findings.operationDelta)}`, detail: `${num(findings.beforeOperations)} → ${num(findings.afterOperations)} total`, tone: findings.operationDelta > 0 ? 'is-warning' : ''},
      {label: 'Virtual p95', value: fmtMs(findings.afterP95), detail: `${findings.p95Reduction >= 0 ? 'down' : 'up'} from ${fmtMs(findings.beforeP95)}`, tone: findings.p95Reduction > 0 ? 'is-good' : 'is-warning'},
      {label: 'Failed under every behavior', value: num(findings.everyBehaviorFails), detail: 'Marked ◆ in the case matrix', tone: 'is-warning'}
    ]
    const shortcutDefs = [
      ['repaired', 'Explore a repaired case', shortcuts.repaired],
      ['remainingFailure', 'Explore a remaining failure', shortcuts.remainingFailure],
      ['everyFailure', 'Explore a case all legal behaviors failed', shortcuts.everyFailure]
    ]
    root.innerHTML = `<div class="ar-results">
      <div class="ar-score-block"><p class="ar-kicker">Unseen cases passed</p>
        <p class="ar-score">${num(before.passed)} <span aria-hidden="true">→</span><span class="sr-only"> to </span> ${num(after.passed)}<small> / ${num(after.attempted)}</small></p>
        <p class="ar-score-note">${num(findings.fixed)} fixed · ${num(findings.newlyBroken)} newly broken · ${num(findings.remainingFailures)} remain failed</p></div>
      <div class="ar-verdict-stack">
        <p class="ar-qualification"><span aria-hidden="true">× </span>${esc(qualificationMessage(findings))}</p>
        <p class="ar-tradeoff"><strong>Tradeoff</strong> · ${esc(tradeoffMessage(findings))}</p>
      </div>
    </div>
    <section class="ar-key-findings" aria-labelledby="ar-findings-heading">
      <h3 id="ar-findings-heading" class="ar-kicker">Key findings from verified replay</h3>
      <dl class="ar-findings-grid">${findingItems.map(item => `<div class="${item.tone}"><dt>${esc(item.label)}</dt><dd>${esc(item.value)}</dd><small>${esc(item.detail)}</small></div>`).join('')}</dl>
    </section>
    <div class="ar-trial-layout" data-mobile-detail="false">
      <section class="ar-matrix-panel" aria-labelledby="ar-matrix-heading">
        <div class="ar-matrix-head">
          <div><h3 id="ar-matrix-heading">Case matrix</h3>
            <p class="ar-note" id="ar-grid-help">Use arrow keys to move through the matrix. Press Enter to inspect a case.</p></div>
          <div class="ar-view-controls" role="group" aria-label="Case display controls">
            <button type="button" data-view-mode="grid" aria-pressed="${viewMode === 'grid'}">Matrix</button>
            <button type="button" data-view-mode="list" aria-pressed="${viewMode === 'list'}">List</button>
            <button type="button" data-reveal-changes aria-pressed="false">Reveal changes</button>
          </div>
        </div>
        <div class="ar-shortcuts" aria-label="Evidence-driven shortcuts">
          ${shortcutDefs.map(([key, label, caseId]) => `<button type="button" data-shortcut="${key}" aria-label="${esc(label)}${caseId ? `: ${esc(caseId)}` : ''}" ${caseId ? '' : 'disabled'}>
            <span>${esc(label)}</span><strong>${esc(caseId ?? 'None')}</strong></button>`).join('')}
        </div>
        <div class="ar-filters" aria-label="Filter cases">${[['all', 'All', ''], ...categories.filter(([id]) => id !== 'withSkip' || groups.get(id).size), allFailed].map(([id, label, symbol]) =>
          `<button type="button" aria-pressed="${id === 'all'}" data-filter="${id}">${symbol ? `<span aria-hidden="true">${symbol} </span>` : ''}${label} <strong>${num(groups.get(id)?.size ?? cases.length)}</strong></button>`).join('')}</div>
        <div class="ar-matrix" data-view="${viewMode}" role="group" aria-label="Unseen case matrix" aria-describedby="ar-grid-help">${cases.map(({caseId}, index) => {
          const [key, label, symbol] = categoryFor(caseId)
          const every = groups.get('every').has(caseId)
          const revisedStatus = cases[index].after?.status ?? 'unknown'
          return `<button type="button" tabindex="${index === 0 ? '0' : '-1'}" aria-pressed="false" data-case="${index}" data-kind="${key}" data-every="${every}" style="--i:${index}"
            aria-label="Case ${index + 1}, ${esc(caseId)}: ${esc(label)}${every ? '; every legal behavior failed' : ''}; revised run ${esc(revisedStatus)}">
            <span class="ar-cell-index" aria-hidden="true">${index + 1}</span>
            <span class="ar-cell-symbol" aria-hidden="true">${symbol}</span>
            <span class="ar-cell-label" aria-hidden="true"><strong>${esc(caseId)}</strong><small>${esc(label)}${every ? ' · ◆ all behaviors failed' : ''}</small></span>
            ${every ? '<sup aria-hidden="true">◆</sup>' : ''}</button>`
        }).join('')}</div>
        <p class="ar-matrix-note">◆ marks cases every legal behavior failed. <span data-reveal-status></span></p>
      </section>
      <aside class="ar-case" aria-label="Case evidence">
        <div class="sr-only" role="status" data-case-status></div>
        <div data-case-detail>${emptyDetail(groups, cases)}</div>
      </aside>
    </div>
    <details class="ar-exhaustive"><summary>Compare all ${data.policies.length} legal behaviors</summary>
      <label>Workload <select>${['unseen', 'historical', 'exposed'].map(group => `<optgroup label="${group[0].toUpperCase() + group.slice(1)}">
        ${data.suites.filter(suite => suite.classification === group).map(suite => `<option value="${esc(suite.id)}">${esc(suiteLabel(suite.id))}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <div class="ar-suite-comparison">${comparison(result, data.references, data.recorded)}</div>
      <p class="ar-note">Historical regressions and earlier exposed cases are not unseen evidence. The original primary still gates qualification.</p></details>`

    const matrix = root.querySelector('.ar-matrix')
    const layout = root.querySelector('.ar-trial-layout')
    const detail = root.querySelector('[data-case-detail]')
    const status = root.querySelector('[data-case-status]')
    const gridHelp = root.querySelector('#ar-grid-help')
    const revealButton = root.querySelector('[data-reveal-changes]')
    const revealStatus = root.querySelector('[data-reveal-status]')
    const cells = [...root.querySelectorAll('[data-case]')]
    const isNarrow = () => matchMedia('(max-width: 760px)').matches
    const rove = index => {
      focusIndex = index
      cells.forEach((cell, cellIndex) => { cell.tabIndex = cellIndex === index ? 0 : -1 })
    }
    const updateSelection = () => cells.forEach((cell, index) => cell.setAttribute('aria-pressed', index === selected))
    const backLabel = () => viewMode === 'list' ? 'Back to case list' : 'Back to case matrix'
    const updateBackLabels = () => {
      for (const label of root.querySelectorAll('[data-back-label]')) label.textContent = backLabel()
    }
    const clearSelection = () => {
      selected = -1
      currentInspected = null
      currentBadge = ''
      runView = 'after'
      mobileDetail = false
      layout.dataset.mobileDetail = 'false'
      updateSelection()
      detail.innerHTML = emptyDetail(groups, cases)
    }
    const applyFilter = id => {
      filter = id
      for (const button of root.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', button.dataset.filter === id)
      cells.forEach((cell, index) => { cell.disabled = id !== 'all' && !groups.get(id).has(cases[index].caseId) })
      const nextFocus = !cells[focusIndex]?.disabled ? focusIndex : cells.findIndex(cell => !cell.disabled)
      rove(nextFocus)
      if (selected >= 0 && cells[selected].disabled) {
        cancelCase()
        clearSelection()
      }
      status.textContent = `${num(id === 'all' ? cases.length : groups.get(id).size)} cases available`
    }
    const setViewMode = mode => {
      viewMode = mode === 'list' ? 'list' : 'grid'
      matrix.dataset.view = viewMode
      for (const button of root.querySelectorAll('[data-view-mode]')) {
        button.setAttribute('aria-pressed', button.dataset.viewMode === viewMode)
      }
      gridHelp.textContent = viewMode === 'list'
        ? 'Use Up and Down arrow keys to move through the case list. Press Enter to inspect a case.'
        : 'Use arrow keys to move through the matrix. Press Enter to inspect a case.'
      updateBackLabels()
    }
    const setChangesRevealed = revealed => {
      changesRevealed = revealed
      matrix.classList.toggle('is-revealing', revealed)
      revealButton.setAttribute('aria-pressed', String(revealed))
      revealButton.textContent = revealed ? 'Hide changes' : 'Reveal changes'
      revealStatus.textContent = revealed
        ? `${num(findings.fixed)} fixed cases highlighted; ${num(findings.newlyBroken)} newly broken.`
        : ''
      status.textContent = revealStatus.textContent || 'All cases shown.'
    }
    const renderDetail = () => {
      if (!currentInspected) return
      detail.innerHTML = inspectedCase(currentInspected, currentBadge, runView, viewMode)
      updateBackLabels()
    }
    const highlightEvent = id => {
      for (const row of detail.querySelectorAll('[data-event-row]')) {
        const active = row.dataset.eventRow === id
        row.classList.toggle('is-active', active)
        const button = row.querySelector('button')
        if (button) button.setAttribute('aria-pressed', String(active))
      }
      const row = [...detail.querySelectorAll('[data-event-row]')].find(item => item.dataset.eventRow === id)
      row?.scrollIntoView({block: 'nearest'})
      status.textContent = `Event ${id} highlighted in the causal trace.`
    }
    const backToCases = () => {
      mobileDetail = false
      layout.dataset.mobileDetail = 'false'
      status.textContent = `Returned to the case ${viewMode === 'list' ? 'list' : 'matrix'}.`
      requestAnimationFrame(() => {
        layout.scrollIntoView({block: 'start'})
        const target = cells[selected >= 0 ? selected : Math.max(0, focusIndex)]
        target?.focus({preventScroll: true})
      })
    }
    const select = async (index, reveal) => {
      if (!Number.isInteger(index) || cells[index]?.disabled) return
      selected = index
      rove(index)
      updateSelection()
      currentInspected = null
      runView = 'after'
      const expected = cases[index]
      status.textContent = `Replaying case ${index + 1}`
      detail.innerHTML = `<div class="ar-case-loading" role="status"><p class="ar-kicker">Case evidence</p><p>Replaying ${esc(expected.caseId)} locally…</p></div>`
      if (reveal && isNarrow()) {
        mobileDetail = true
        layout.dataset.mobileDetail = 'true'
      }
      try {
        const inspected = await inspect(expected.caseId, expected)
        if (!active || selected !== index) return
        currentInspected = inspected
        currentBadge = groups.get('every').has(inspected.caseId) ? allFailed[1] : categoryFor(inspected.caseId)[1]
        renderDetail()
        status.textContent = `Case ${index + 1}: ${currentBadge}. Evidence ready.`
        if (reveal && isNarrow()) {
          layout.scrollIntoView({block: 'start'})
          detail.querySelector('h3')?.focus({preventScroll: true})
        }
      } catch (error) {
        if (!active || selected !== index || error.message === 'Run superseded') return
        detail.textContent = `Case not verified · ${error.message}`
        status.textContent = detail.textContent
      }
    }
    root.onclick = event => {
      const button = event.target.closest('button')
      if (!button) return
      if (button.dataset.filter) return applyFilter(button.dataset.filter)
      if (button.dataset.viewMode) return setViewMode(button.dataset.viewMode)
      if (button.hasAttribute('data-reveal-changes')) return setChangesRevealed(!changesRevealed)
      if (button.dataset.shortcut) {
        const caseId = shortcuts[button.dataset.shortcut]
        const index = caseIndex.get(caseId)
        if (index === undefined) return
        applyFilter('all')
        select(index, isNarrow())
        return
      }
      if (button.hasAttribute('data-back-to-cases')) return backToCases()
      if (button.dataset.caseRun) {
        runView = button.dataset.caseRun
        renderDetail()
        return
      }
      if (button.dataset.citeEvent) {
        const id = button.dataset.citeEvent
        if (!currentInspected) return
        const currentRun = runView === 'before' ? currentInspected.before : currentInspected.after
        if (!currentRun.events.some(item => item.eventId === id)) {
          runView = currentInspected.before.events.some(item => item.eventId === id) ? 'before' : 'after'
          renderDetail()
        }
        highlightEvent(id)
        return
      }
      if (button.dataset.case !== undefined) select(Number(button.dataset.case), isNarrow())
    }
    matrix.onkeydown = event => {
      const gridSteps = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10}
      const listSteps = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1}
      const steps = viewMode === 'list' ? listSteps : gridSteps
      const delta = steps[event.key]
      const home = event.key === 'Home'
      const end = event.key === 'End'
      if (!delta && !home && !end) return
      event.preventDefault()
      const index = Number(event.target.dataset.case)
      const step = home ? 1 : end ? -1 : delta
      for (let target = home ? 0 : end ? cells.length - 1 : index + delta; cells[target]; target += step) {
        if (cells[target].disabled) continue
        rove(target)
        cells[target].focus()
        break
      }
    }
    root.querySelector('select').onchange = async event => {
      const slot = root.querySelector('.ar-suite-comparison')
      const id = event.target.value
      const token = ++compareVersion
      slot.textContent = `Replaying ${suiteLabel(id)}…`
      try {
        const suite = await getSuite(id)
        if (active && token === compareVersion) slot.innerHTML = comparison(suite, data.references, data.recorded)
      } catch (error) {
        if (active && token === compareVersion) slot.textContent = `Suite not verified · ${error.message}`
      }
    }
    setViewMode(viewMode)
  }).catch(error => { if (active) root.firstElementChild.textContent = `Trial not verified · ${error.message}` })
  return () => { active = false }
}
