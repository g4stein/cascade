import './ai-repair.css'
import raw from '../data/repair-demo.json?raw'
import {LabWorkerClient} from '../lab/worker-client.mjs'
import {escapeHtml as esc, fmtMs, fmtNumber as num, eventLabel, downloadText} from '../ui/format.mjs'
import {mountTiming} from './repair-timing.mjs'
import {mountTrial} from './repair-trial.mjs'

const data = JSON.parse(raw)
const {incident, first, counterexample} = data.opening
const chapters = ['The incident', 'The first repair', 'The counterexample', 'The revision', 'The independent trial']
const shortChapters = ['Incident', 'First repair', 'Boundary', 'Revision', 'Trial']
const lead = [
  'The first payment committed, but the confirmation arrived after the client had already retried.',
  'The first response changed three policy settings. It passed the incident that prompted it.',
  'Drop the acknowledgment. Both policies look for the same charge; they start looking at different times.',
  'The revision changes when recovery starts, not how it works.',
  'Both repairs face the same saved workload, sampled after the revision was frozen.'
]
const countWords = (count, unit) => `${['No', 'One', 'Two'][count] ?? num(count)} ${unit}${count === 1 ? '' : 's'}`
const incidentTitle = `${countWords(incident.row.completed, 'ticket')}. ${countWords(incident.events.filter(e => e.type === 'PaymentCommitted').length, 'charge')}.`
const subtitles = [incidentTitle, 'Wait longer. Key by order.', 'The deadline test', 'Start recovery sooner.', 'The unseen trial']
const number = i => String(i + 1).padStart(2, '0')
const worker = () => new LabWorkerClient(() => new Worker(new URL('../lab/repair-worker.mjs', import.meta.url), {type: 'module'}))
const evidence = (run, events) => `<ol class="ar-evidence">${events.map(e => `<li>
  <time>${fmtMs(e.virtualMs)}</time><span>${esc(eventLabel(e.type))}${e.chargeId ? ` · ${esc(e.chargeId)}` : ''}</span>
  <code>${esc(e.eventId)}${e.parentEventId ? ` ← ${esc(e.parentEventId)}` : ''}</code></li>`).join('')}</ol>`
const policy = behavior => data.policies.find(p => `${p.keyMode}/${p.recovery}/${p.timeoutMultiplier}` === behavior)
const fields = behavior => {
  const p = policy(behavior)
  return `<dl class="ar-spec"><div><dt>Payment key</dt><dd>${esc(p.keyMode)}</dd></div><div><dt>Recovery</dt><dd>${esc(p.recovery)}</dd></div><div><dt>Timeout</dt><dd>${num(p.timeoutMultiplier)}×</dd></div></dl>`
}
const finding = run => run.findings.map(f => `<p class="ar-finding"><strong>${esc(f.check)}</strong> · ${esc(f.explanation)} <code>${esc(f.eventIds.join(', '))}</code></p>`).join('')
const narrative = record => `<div class="ar-notebook"><p class="ar-kicker">Recorded model response</p>
  <blockquote>${esc(record.diagnosis)}</blockquote>
  <p class="ar-note">Provider-reported label: <code>${esc(record.modelLabel)}</code> · identity not authenticated</p>
  <details><summary>Model assumptions &amp; cited events</summary><ul>${record.assumptions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
  <p><code>${esc(record.eventIds.join(', '))}</code></p></details></div>`

class AIRepair extends HTMLElement {
  chapter = 0
  suites = new Map()
  suiteWorker = worker()
  caseWorker = worker()
  verifier = worker()
  disposeChapter = () => {}
  ready = false

  connectedCallback() {
    if (this.ready) return
    this.ready = true
    this.innerHTML = `<main class="ar-exhibit">
      <header class="ar-header"><div><p class="ar-kicker">CASCADE / Recorded experiment</p><h1>AI Repair</h1></div>
        <div class="ar-header-actions"><button type="button" data-ar-verify>Verify experiment</button>
          <button type="button" data-ar-download>Export evidence</button></div></header>
      <p class="ar-verification" role="status">Recorded inference · simulated execution · offline replay available</p>
      <nav class="ar-chapters" aria-label="Experiment chapters">${chapters.map((name, i) =>
        `<button type="button" data-chapter="${i}" aria-label="${i === 2 ? 'The counterexample: deadline boundary' : name}"><span class="ar-index">${number(i)}</span><span class="ar-long">${name}</span><span class="ar-short">${shortChapters[i]}</span></button>`).join('')}</nav>
      <section class="ar-chapter" aria-labelledby="ar-title"></section>
    </main>`
    this.onclick = e => {
      const chapter = e.target.closest('[data-chapter]')
      if (chapter) this.show(Number(chapter.dataset.chapter), chapter.closest('.ar-chapter') !== null)
      else if (e.target.closest('[data-ar-verify]')) this.verify()
      else if (e.target.closest('[data-ar-download]')) downloadText('cascade-repair-demo.json', raw)
    }
    this.show(0)
  }

  disconnectedCallback() {
    // The application can move the mounted exhibit when changing theme.
    queueMicrotask(() => {
      if (this.isConnected) return
      this.disposeChapter()
      this.suiteWorker.dispose()
      this.caseWorker.dispose()
      this.verifier.dispose()
      this.ready = false
    })
  }

  async getSuite(id) {
    if (this.suites.has(id)) return this.suites.get(id)
    const result = await this.suiteWorker.run('suite', {data, suiteId: id})
    this.suites.set(id, result)
    return result
  }

  async verify() {
    const button = this.querySelector('[data-ar-verify]')
    const status = this.querySelector('.ar-verification')
    const update = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone }
    button.disabled = true
    try {
      const suites = await this.verifier.run('verify', {data}, progress => update(progress))
      for (const suite of suites) this.suites.set(suite.id, suite)
      const cases = suites.find(s => s.id === 'unseen').cases.length
      update(`Verified locally · ${suites.length} suites matched, including all ${cases} unseen cases. Model identity is not verified.`, 'pass')
    } catch (error) {
      update(`Not verified · ${error.message}`, 'fail')
    } finally { button.disabled = false }
  }

  show(index, focus = false) {
    this.disposeChapter()
    this.suiteWorker.cancel()
    this.caseWorker.cancel()
    this.chapter = index
    for (const button of this.querySelectorAll('.ar-chapters button')) {
      if (Number(button.dataset.chapter) === index) button.setAttribute('aria-current', 'step')
      else button.removeAttribute('aria-current')
    }
    const panel = this.querySelector('.ar-chapter')
    panel.innerHTML = `<div class="ar-heading"><p class="ar-kicker">${number(index)} / ${chapters[index]}</p>
      <h2 id="ar-title" tabindex="-1">${subtitles[index]}</h2><p>${lead[index]}</p></div><div class="ar-content"></div>
      ${index < 4 ? `<div class="ar-next"><button type="button" class="ar-primary" data-chapter="${index + 1}">${chapters[index + 1]} <span aria-hidden="true">→</span></button></div>` : ''}`
    const body = panel.querySelector('.ar-content')
    this.disposeChapter = () => {}
    if (index === 0) {
      const charges = incident.events.filter(e => e.type === 'PaymentCommitted')
      body.innerHTML = `<div class="ar-split"><div class="ar-notebook ar-receipts"><p class="ar-kicker">Last Ticket · Fresh Key</p>
        ${charges.map((e, i) => `<div class="ar-receipt${i ? ' duplicate' : ''}"><span>${i ? 'Duplicate commit' : 'First commit'}</span>
          <strong>${esc(e.chargeId)}</strong><small>${fmtMs(e.virtualMs)} · ${esc(e.eventId)}</small></div>`).join('')}
        ${finding(incident)}</div><div><p class="ar-kicker">Causal trace · virtual time</p>
        ${evidence(incident, incident.events.filter(e => ['PaymentCommitted', 'Timeout', 'ResponseReceived', 'TicketIssued'].includes(e.type) ||
          (e.type === 'PaymentRequested' && e.parentEventId && incident.events.some(parent => parent.eventId === e.parentEventId && parent.type === 'Timeout'))))}</div></div>`
    } else if (index === 1) {
      const record = data.recorded.first
      body.innerHTML = `<div class="ar-split">${narrative(record)}<div><p class="ar-kicker">Proposed policy</p>
        <p class="ar-behavior"><code>${esc(record.behavior)}</code></p>${fields(record.behavior)}
        <p><strong>Primary: ${esc(first.row.status)}</strong> · ${num(first.row.operations)} provider operation · ticket at ${fmtMs(first.row.latencies[0])}.</p>
        <details><summary>Inspect the primary replay</summary>${evidence(first, first.events.filter(e => e.orderId))}</details></div></div>`
    } else if (index === 2) {
      this.disposeChapter = mountTiming(body, counterexample, data.suites.find(s => s.id === 'selected-counterexample').cases[0].scenario)
    } else if (index === 3) {
      const {first, revision} = data.recorded
      const reference = Object.entries(data.references).find(([, behavior]) => behavior === revision.behavior)?.[0]
      body.innerHTML = `<div class="ar-split"><div><p class="ar-kicker">One setting changed</p>
        <p class="ar-behavior">${num(policy(first.behavior).timeoutMultiplier)}× <span aria-hidden="true">→</span> ${num(policy(revision.behavior).timeoutMultiplier)}×</p>
        ${fields(revision.behavior)}<p>${reference === 'reconcile' ? '<strong>Same behavior as Reconciliation.</strong> It is evaluated once, not ranked as an extra contender.' : ''}</p>
        <p class="ar-note">The timing still depends on a successful lookup and enough time left before the deadline.</p></div>${narrative(revision)}</div>`
    } else {
      this.disposeChapter = mountTrial(body, {data, getSuite: id => this.getSuite(id),
        inspect: (caseId, expected) => this.caseWorker.run('case', {data, caseId, expected}),
        cancelCase: () => this.caseWorker.cancel(), evidence})
    }
    if (focus) panel.querySelector('h2').focus()
  }
}

customElements.define('cascade-ai-repair', AIRepair)
