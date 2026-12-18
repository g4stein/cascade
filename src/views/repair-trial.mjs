import {escapeHtml as esc, fmtMs, fmtNumber as num} from '../ui/format.mjs'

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
const signed = n => `${n > 0 ? '+' : ''}${num(n)}`

function comparison(result, references, record) {
  return `<p class="ar-note">Each distinct behavior runs once. Strict qualification requires a passing primary and every case to pass.
    Qualified behaviors rank by completion, operations per completion, pooled virtual p95, then complexity; ties share rank.</p>
    <table class="ar-table"><caption class="sr-only">Distinct legal behaviors</caption><thead><tr>
      <th scope="col">Behavior</th><th scope="col">Primary / cases</th><th scope="col">Ops</th><th scope="col">p95</th><th scope="col">Rank</th></tr></thead><tbody>
    ${result.candidates.map(c => {
      const names = Object.entries(references).filter(([, behavior]) => behavior === c.behavior).map(([ref]) => referenceLabels[ref])
      if (c.behavior === record.first.behavior) names.push('Original AI')
      if (c.behavior === record.revision.behavior) names.push('Revised AI')
      const {metrics: m} = c
      return `<tr><th scope="row"><code>${esc(c.behavior)}</code><small>${names.join(' · ')}</small></th>
      <td>${esc(c.primary)}${m.attempted ? ` / ${m.passed}/${m.attempted}${m.skipped ? ` (${m.skipped} skipped)` : ''}` : ''}</td>
      <td>${m.attempted ? num(m.operations) : '—'}</td><td>${fmtMs(m.virtualP95Ms)}</td>
      <td>${c.qualified ? num(c.rank) : '—'}</td></tr>`
    }).join('')}</tbody></table>`
}

function describeFault(f) {
  if (f.type === 'drop') return `Dropped acknowledgment · attempt ${f.attempt}`
  if (f.type === 'restart') return `Worker restart at ${fmtMs(f.atMs)}`
  if (f.type === 'duplicate') return `Duplicate acknowledgment after ${fmtMs(f.delayMs)} · attempt ${f.attempt}`
  if (f.type === 'delay') return `Acknowledgment delayed ${fmtMs(f.delayMs)} · attempt ${f.attempt}`
  if (f.type === 'unavailable') return `Provider unavailable ${fmtMs(f.atMs)}–${fmtMs(f.endMs)}`
  return 'Payment declined'
}

function inspectedCase(result, evidence, badge) {
  const {scenario: s} = result
  return `<p class="ar-kicker">${esc(badge)}</p><h3>${esc(result.caseId)}</h3>
    <p>${s.faults.length ? s.faults.map(describeFault).map(esc).join(' · ') : 'No injected fault'}</p>
    <dl class="ar-spec"><div><dt>Arrival</dt><dd>${fmtMs(s.orders[0].atMs)}</dd></div>
    <div><dt>Lookup</dt><dd>${s.provider.lookup ? fmtMs(s.provider.lookupMs) : 'Unsupported'}</dd></div>
    <div><dt>Deadline</dt><dd>${fmtMs(s.requirements.deadlineMs)}</dd></div></dl>
    <details><summary>All input conditions</summary><p>Base timeout: ${fmtMs(s.client.timeoutMs)} · Retry budget: ${num(s.client.retryBudget)} · Atomic keys: ${s.provider.atomicKeys ? 'yes' : 'no'}</p>
      <p>Processing: ${fmtMs(s.provider.processMs)} · First acknowledgment delay: ${fmtMs(s.provider.ackMs)} · Retry acknowledgment delay: ${fmtMs(s.provider.retryAckMs)} · Acknowledgment required: ${s.requirements.requireAck ? 'yes' : 'no'}</p></details>
    <div class="ar-case-outcomes">${[result.before, result.after].map((run, index) => `<section>
      <h4>${index ? 'Revised' : 'Original'} <span data-tone="${esc(run.row.status)}">${esc(run.row.status)}</span></h4>
      <p>${run.row.status === 'skipped' ? esc(run.row.reason) : `${run.row.latencies.length ? run.row.latencies.map(fmtMs).join(', ') + ' to ticket' : 'No ticket'} · ${num(run.row.operations)} ops`}</p>
      ${run.findings.map(f => `<p class="ar-finding"><strong>${esc(f.check)}</strong> · ${esc(f.explanation)} <code>${esc(f.eventIds.join(', '))}</code></p>`).join('')}
      <details><summary>${index ? 'Revised' : 'Original'} causal events</summary>${evidence(run, run.events)}
      <p class="ar-note">Trace SHA-256 <code>${esc(run.row.digest)}</code><br>Scheduler SHA-256 <code>${esc(run.row.taskDigest)}</code></p></details></section>`).join('')}</div>`
}

export function mountTrial(root, {data, getSuite, inspect, cancelCase, evidence}) {
  let active = true, selected = -1, focusIndex = 0, filter = 'all', compareVersion = 0
  root.innerHTML = '<p role="status">Replaying the saved unseen workload locally…</p>'
  getSuite('unseen').then(result => {
    if (!active) return
    const {paired, cases} = result
    const before = paired.original.metrics, after = paired.revised.metrics
    const groups = new Map(categories.map(([id]) => [id, new Set(paired.transitions[id].map(item => item.caseId ?? item))]))
    groups.set('every', new Set(paired.everyBehaviorFails))
    const categoryFor = id => categories.find(([key]) => groups.get(key).has(id))
    root.innerHTML = `<div class="ar-results"><div><p class="ar-kicker">Unseen cases passed</p>
      <p class="ar-score">${num(before.passed)} <span aria-hidden="true">→</span><span class="sr-only"> to </span> ${num(after.passed)}<small> / ${num(after.attempted)}</small></p></div>
      <dl class="ar-metrics"><div><dt>Deadline failures</dt><dd>${num(before.deadlineFailures)} → ${num(after.deadlineFailures)}</dd></div>
      <div><dt>Provider operations</dt><dd>${num(before.operations)} → ${num(after.operations)} <strong>(${signed(after.operations - before.operations)})</strong></dd></div>
      <div><dt>Virtual p95</dt><dd>${fmtMs(before.virtualP95Ms)} → ${fmtMs(after.virtualP95Ms)}</dd></div></dl></div>
      <p class="ar-qualification">${!paired.original.qualified && !paired.revised.qualified ? 'Neither repair strictly qualifies.' : 'See strict qualification below.'} ${num(after.deadlineFailures)} revised deadline failures remain.</p>
      <div class="ar-trial-layout"><section aria-labelledby="ar-matrix-heading"><h3 id="ar-matrix-heading">Case matrix</h3>
      <p class="ar-note" id="ar-grid-help">Select a case to inspect it. Use arrow keys to move through the matrix.</p>
      <div class="ar-filters" aria-label="Filter cases">${[['all', 'All', ''], ...categories.filter(([id]) => id !== 'withSkip' || groups.get(id).size), allFailed].map(([id, label, symbol]) =>
        `<button type="button" aria-pressed="${id === 'all'}" data-filter="${id}">${symbol ? `<span aria-hidden="true">${symbol} </span>` : ''}${label} <strong>${num(groups.get(id)?.size ?? cases.length)}</strong></button>`).join('')}</div>
      <div class="ar-matrix" role="group" aria-label="Unseen case matrix" aria-describedby="ar-grid-help">${cases.map(({caseId}, i) => {
        const [key, label, symbol] = categoryFor(caseId)
        const every = groups.get('every').has(caseId)
        return `<button type="button" tabindex="${i === 0 ? '0' : '-1'}" aria-pressed="false" data-case="${i}" data-kind="${key}"
          aria-label="Case ${i + 1}: ${label}${every ? '; every legal behavior failed' : ''}"><span aria-hidden="true">${symbol}${every ? '<sup>◆</sup>' : ''}</span></button>`
      }).join('')}</div></section>
      <aside class="ar-case"><div class="sr-only" role="status" data-case-status></div><div data-case-detail><p class="ar-kicker">Case evidence</p><h3>Select a case</h3>
        <p>Compare its input, verdicts and causal events.</p></div></aside></div>
      <details class="ar-exhaustive"><summary>Compare all ${data.policies.length} legal behaviors</summary>
        <label>Workload <select>${['unseen', 'historical', 'exposed'].map(group => `<optgroup label="${group[0].toUpperCase() + group.slice(1)}">
          ${data.suites.filter(s => s.classification === group).map(s => `<option value="${esc(s.id)}">${esc(suiteLabel(s.id))}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <div class="ar-suite-comparison">${comparison(result, data.references, data.recorded)}</div>
        <p class="ar-note">Historical regressions and earlier exposed cases are not unseen evidence. The original primary still gates qualification.</p></details>`
    const cells = [...root.querySelectorAll('[data-case]')]
    const detail = root.querySelector('[data-case-detail]')
    const status = root.querySelector('[data-case-status]')
    const rove = i => { focusIndex = i; cells.forEach((cell, j) => { cell.tabIndex = i === j ? 0 : -1 }) }
    const updateSelection = () => cells.forEach((cell, i) => cell.setAttribute('aria-pressed', i === selected))
    const applyFilter = id => {
      filter = id
      for (const button of root.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', button.dataset.filter === id)
      cells.forEach((cell, i) => { cell.disabled = id !== 'all' && !groups.get(id).has(cases[i].caseId) })
      rove(!cells[focusIndex]?.disabled ? focusIndex : cells.findIndex(cell => !cell.disabled))
      if (selected >= 0 && cells[selected].disabled) {
        selected = -1
        cancelCase()
        updateSelection()
        detail.innerHTML = '<p class="ar-kicker">Case evidence</p><h3>Select a case</h3>'
      }
      status.textContent = `${num(filter === 'all' ? cases.length : groups.get(filter).size)} cases available`
    }
    const select = async (i, reveal) => {
      if (!Number.isInteger(i) || cells[i]?.disabled) return
      selected = i
      rove(i)
      updateSelection()
      const expected = cases[i]
      status.textContent = `Replaying case ${i + 1}`
      detail.textContent = `Replaying ${expected.caseId}…`
      try {
        const inspected = await inspect(expected.caseId, expected)
        if (!active || selected !== i) return
        const badge = groups.get('every').has(inspected.caseId) ? allFailed[1] : categoryFor(inspected.caseId)[1]
        detail.innerHTML = inspectedCase(inspected, evidence, badge)
        status.textContent = `Case ${i + 1}: ${badge}. Evidence ready.`
        if (reveal) detail.scrollIntoView({block: 'start'})
      } catch (error) {
        if (!active || selected !== i || error.message === 'Run superseded') return
        status.textContent = detail.textContent = `Case not verified · ${error.message}`
      }
    }
    root.onclick = event => {
      const button = event.target.closest('button')
      if (button?.dataset.filter) applyFilter(button.dataset.filter)
      if (button?.dataset.case !== undefined) select(Number(button.dataset.case),
        event.detail > 0 && matchMedia('(max-width: 760px)').matches)
    }
    root.querySelector('.ar-matrix').onkeydown = event => {
      const steps = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10}
      const delta = steps[event.key], home = event.key === 'Home', end = event.key === 'End'
      if (!delta && !home && !end) return
      event.preventDefault()
      const i = Number(event.target.dataset.case)
      const step = home ? 1 : end ? -1 : delta
      for (let target = home ? 0 : end ? cells.length - 1 : i + delta; cells[target]; target += step) {
        if (cells[target].disabled) continue
        rove(target)
        cells[target].focus()
        break
      }
    }
    root.querySelector('select').onchange = async e => {
      const slot = root.querySelector('.ar-suite-comparison')
      const id = e.target.value, token = ++compareVersion
      slot.textContent = `Replaying ${suiteLabel(id)}…`
      try {
        const suite = await getSuite(id)
        if (active && token === compareVersion) slot.innerHTML = comparison(suite, data.references, data.recorded)
      } catch (error) {
        if (active && token === compareVersion) slot.textContent = `Suite not verified · ${error.message}`
      }
    }
  }).catch(error => { if (active) root.firstElementChild.textContent = `Trial not verified · ${error.message}` })
  return () => { active = false }
}
