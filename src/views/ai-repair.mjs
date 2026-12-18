import './ai-repair.css'
import raw from '../data/repair-demo.json?raw'
import {LabWorkerClient} from '../lab/worker-client.mjs'
import {escapeHtml as esc, eventLabel, fmtMs, fmtNumber as num, downloadText, formatMoney} from '../ui/format.mjs'
import {laneOutcome, summarizeCaseRun, summarizeCounterexample} from './repair-evidence.mjs'
import {mountTiming} from './repair-timing.mjs'
import {mountTrial} from './repair-trial.mjs'

const data = JSON.parse(raw)
const {incident, first, counterexample} = data.opening
const incidentScenario = data.suites.find(suite => suite.id === 'original-primary').primary
const counterScenario = data.suites.find(suite => suite.id === 'selected-counterexample').cases[0].scenario
const counterSummary = summarizeCounterexample(counterexample, counterScenario)
const firstSummary = summarizeCaseRun(first, incidentScenario)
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
const incidentTitle = `${countWords(incident.row.completed, 'ticket')}. ${countWords(incident.events.filter(event => event.type === 'PaymentCommitted').length, 'charge')}.`
const subtitles = [incidentTitle, 'Wait longer. Key by order.', 'The deadline test', 'Start recovery sooner.', 'The unseen trial']
const number = index => String(index + 1).padStart(2, '0')
const worker = () => new LabWorkerClient(() => new Worker(new URL('../lab/repair-worker.mjs', import.meta.url), {type: 'module'}))
const evidence = (run, events) => `<ol class="ar-evidence">${events.map(event => `<li>
  <time>${fmtMs(event.virtualMs)}</time><span>${esc(eventLabel(event.type))}${event.chargeId ? ` · ${esc(event.chargeId)}` : ''}</span>
  <code>${esc(event.eventId)}${event.parentEventId ? ` ← ${esc(event.parentEventId)}` : ''}</code></li>`).join('')}</ol>`
const policy = behavior => data.policies.find(item => `${item.keyMode}/${item.recovery}/${item.timeoutMultiplier}` === behavior)
const fields = behavior => {
  const item = policy(behavior)
  return `<dl class="ar-spec"><div><dt>Payment key</dt><dd>${esc(item.keyMode)}</dd></div><div><dt>Recovery</dt><dd>${esc(item.recovery)}</dd></div><div><dt>Timeout</dt><dd>${num(item.timeoutMultiplier)}×</dd></div></dl>`
}
const narrative = record => `<div class="ar-notebook"><p class="ar-kicker">Recorded model response</p>
  <blockquote>${esc(record.diagnosis)}</blockquote>
  <p class="ar-note">Provider-reported label: <code>${esc(record.modelLabel)}</code> · identity not authenticated</p>
  <details><summary>Model assumptions &amp; cited events</summary><ul>${record.assumptions.map(item => `<li>${esc(item)}</li>`).join('')}</ul>
  <p><code>${esc(record.eventIds.join(', '))}</code></p></details></div>`

const bridgeLabel = event => {
  if (event.type === 'PaymentCommitted') return `${event.chargeId} commits`
  if (event.type === 'Timeout') return 'Client timeout'
  if (event.type === 'PaymentRequested') return `Retry attempt ${event.attemptId}`
  if (event.type === 'ResponseReceived') return `Late ack ${event.chargeId}`
  return eventLabel(event.type)
}

function incidentMarkup() {
  const order = incidentScenario.orders[0]
  const charges = incident.events.filter(event => event.type === 'PaymentCommitted')
  const timeout = incident.events.find(event => event.type === 'Timeout')
  const firstCommit = charges[0]
  const secondCommit = charges[1]
  const lateAck = incident.events.find(event => event.type === 'ResponseReceived' &&
    firstCommit && event.chargeId === firstCommit.chargeId && timeout && event.virtualMs > timeout.virtualMs)
  const retry = incident.events.find(event => event.type === 'PaymentRequested' &&
    secondCommit && event.attemptId === secondCommit.attemptId)
  const bridgeIds = new Set([firstCommit, timeout, retry, lateAck, secondCommit].filter(Boolean).map(event => event.eventId))
  const bridgeEvents = incident.events.filter(event => bridgeIds.has(event.eventId))
  const traceTypes = new Set(['OrderArrived', 'PaymentRequested', 'PaymentCommitted', 'ResponseDispatched',
    'ResponseReceived', 'Timeout', 'TicketIssued', 'RunEnded'])
  const traceEvents = incident.events.filter(event => traceTypes.has(event.type))
  const citedBy = new Map()
  for (const finding of incident.findings) for (const id of finding.eventIds) {
    if (!citedBy.has(id)) citedBy.set(id, [])
    citedBy.get(id).push(finding.check)
  }
  const summaryText = firstCommit && secondCommit && timeout && lateAck
    ? `${firstCommit.chargeId} committed at ${fmtMs(firstCommit.virtualMs)}. Its response arrived at ${fmtMs(lateAck.virtualMs)}, after the ${fmtMs(timeout.virtualMs)} timeout triggered attempt ${secondCommit.attemptId}; ${secondCommit.chargeId} committed at ${fmtMs(secondCommit.virtualMs)}.`
    : ''
  return `<div class="ar-incident-layout">
    <section class="ar-receipts-panel" aria-labelledby="ar-incident-receipts">
      <div class="ar-panel-head">
        <div><p class="ar-kicker">Last Ticket · Fresh Key</p><h3 id="ar-incident-receipts">Two commits for one ticket</h3></div>
        <span class="ar-panel-meta">${fmtMs(incident.row.latencies[0])} to ticket · ${num(incident.row.operations)} provider ops</span>
      </div>
      <div class="ar-receipts">${charges.map((event, index) => {
        const duplicate = index > 0
        return `<article class="ar-paper-receipt ${duplicate ? 'duplicate' : ''}" data-receipt-event="${event.eventId}">
          <div class="ar-receipt-head"><span>${duplicate ? 'Additional charge' : 'Payment receipt'}</span><span>Attempt ${event.attemptId}</span></div>
          <p class="ar-receipt-amount">${esc(formatMoney(order.amountMinor))}</p>
          <dl class="ar-receipt-facts">
            <div><dt>Charge</dt><dd>${esc(event.chargeId)}</dd></div>
            <div><dt>Committed</dt><dd>${fmtMs(event.virtualMs)}</dd></div>
            <div><dt>Order</dt><dd>${esc(order.id)}</dd></div>
            <div><dt>Seat</dt><dd>${esc(order.seatId)}</dd></div>
            <div><dt>Buyer</dt><dd>${esc(order.buyerId ?? '—')}</dd></div>
            <div><dt>Event</dt><dd>${esc(event.eventId)}</dd></div>
          </dl>
          <div class="ar-receipt-foot"><span>${duplicate ? 'Duplicate commit' : 'Committed'}</span>
            <button type="button" data-incident-event="${event.eventId}" aria-pressed="false" aria-label="Show ${esc(event.eventId)} in causal trace">Trace ${esc(event.eventId)}</button></div>
        </article>`
      }).join('')}</div>
      ${summaryText ? `<p class="ar-incident-summary">${esc(summaryText)}</p>` : ''}
      <ol class="ar-causal-bridge" aria-label="Duplicate charge causal bridge">${bridgeEvents.map(event => `<li>
        <button type="button" data-incident-event="${event.eventId}" aria-pressed="false"><strong>${fmtMs(event.virtualMs)}</strong><span>${esc(bridgeLabel(event))}</span></button></li>`).join('')}</ol>
      ${incident.findings.map(finding => `<p class="ar-finding"><strong>${esc(finding.check)}</strong> · ${esc(finding.explanation)}
        ${finding.eventIds.map(id => `<button type="button" class="ar-cite-btn" data-incident-event="${id}" aria-pressed="false" aria-label="Highlight ${esc(id)} in causal trace">${esc(id)}</button>`).join('')}</p>`).join('')}
    </section>
    <section class="ar-trace-panel" aria-labelledby="ar-incident-trace-heading">
      <div class="ar-trace-head"><p class="ar-kicker" id="ar-incident-trace-heading">Causal trace · virtual time</p>
        <span class="ar-panel-meta">Select an event to link receipts and causes</span></div>
      <ol class="ar-incident-trace">${traceEvents.map(event => `<li class="${citedBy.has(event.eventId) ? 'is-cited' : ''}" data-trace-row="${event.eventId}">
        <button type="button" data-incident-event="${event.eventId}" aria-pressed="false">
          <time>${fmtMs(event.virtualMs)}</time>
          <span class="ar-trace-label">${esc(eventLabel(event.type))}${event.chargeId ? ` · ${esc(event.chargeId)}` : ''}${citedBy.has(event.eventId) ? ' ◆' : ''}</span>
          <code>${esc(event.eventId)}${event.parentEventId ? ` ← ${esc(event.parentEventId)}` : ''}</code>
        </button></li>`).join('')}</ol>
      <div class="ar-incident-detail" data-incident-detail aria-live="polite"></div>
    </section>
  </div>`
}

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
      <header class="ar-header">
        <div class="ar-title"><p class="ar-kicker">CASCADE / Recorded experiment</p><h1>AI Repair</h1></div>
        <div class="ar-header-side">
          <p class="ar-verification" role="status">Recorded inference · simulated execution · offline replay available</p>
          <div class="ar-header-actions">
            <button type="button" data-ar-verify aria-label="Verify experiment"><span class="ar-btn-long">Verify experiment</span><span class="ar-btn-short">Verify</span></button>
            <button type="button" data-ar-download aria-label="Export evidence"><span class="ar-btn-long">Export evidence</span><span class="ar-btn-short">Export</span></button>
          </div>
        </div>
      </header>
      <nav class="ar-chapters" aria-label="Experiment chapters">${chapters.map((name, index) =>
        `<button type="button" data-chapter="${index}" aria-label="${index === 2 ? 'The counterexample: deadline boundary' : name}"><span class="ar-index">${number(index)}</span><span class="ar-long">${name}</span><span class="ar-short">${shortChapters[index]}</span></button>`).join('')}</nav>
      <section class="ar-chapter" aria-labelledby="ar-title"></section>
    </main>`
    this.onclick = event => {
      const chapter = event.target.closest('[data-chapter]')
      if (chapter) this.show(Number(chapter.dataset.chapter), chapter.closest('.ar-chapter') !== null)
      else if (event.target.closest('[data-ar-verify]')) this.verify()
      else if (event.target.closest('[data-ar-download]')) downloadText('cascade-repair-demo.json', raw)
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
      const cases = suites.find(suite => suite.id === 'unseen').cases.length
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
      body.innerHTML = incidentMarkup()
      const selectIncident = id => {
        const event = incident.events.find(item => item.eventId === id)
        if (!event) return
        for (const button of body.querySelectorAll('[data-incident-event]')) {
          button.setAttribute('aria-pressed', String(button.dataset.incidentEvent === id))
        }
        for (const receipt of body.querySelectorAll('[data-receipt-event]')) {
          receipt.classList.toggle('active', receipt.dataset.receiptEvent === id)
        }
        const parent = event.parentEventId ? incident.events.find(item => item.eventId === event.parentEventId) : null
        const cited = incident.findings.filter(finding => finding.eventIds.includes(id)).map(finding => finding.check)
        const detail = body.querySelector('[data-incident-detail]')
        detail.innerHTML = `<strong>${esc(event.eventId)} · ${esc(eventLabel(event.type))}${event.chargeId ? ` · ${esc(event.chargeId)}` : ''}</strong>
          <span>${fmtMs(event.virtualMs)}${parent ? ` · after ${esc(eventLabel(parent.type))} (${esc(parent.eventId)})` : ''}${cited.length ? ` · cited by ${esc(cited.join(', '))}` : ''}</span>`
      }
      body.onclick = event => {
        const target = event.target.closest('[data-incident-event]')
        if (target) selectIncident(target.dataset.incidentEvent)
      }
      const defaultEvent = incident.findings.at(-1)?.eventIds.at(-1) ??
        incident.events.findLast(event => event.type === 'PaymentCommitted')?.eventId ?? incident.events.at(-1)?.eventId
      selectIncident(defaultEvent)
    } else if (index === 1) {
      const record = data.recorded.first
      body.innerHTML = `<div class="ar-split ar-first-repair">${narrative(record)}<div class="ar-policy-panel"><p class="ar-kicker">Proposed policy</p>
        <p class="ar-behavior"><code>${esc(record.behavior)}</code></p>${fields(record.behavior)}
        <div class="ar-policy-result">
          <div><span>Primary incident</span><strong data-tone="${esc(first.row.status)}">${esc(firstSummary.verdict)}</strong></div>
          <div><span>Time to ticket</span><strong>${fmtMs(firstSummary.elapsedMs)}</strong></div>
          <div><span>Provider operations</span><strong>${num(first.row.operations)}</strong></div>
        </div>
        <details><summary>Inspect the primary replay</summary>${evidence(first, first.events.filter(event => event.orderId))}</details></div></div>`
    } else if (index === 2) {
      this.disposeChapter = mountTiming(body, counterexample, counterScenario)
    } else if (index === 3) {
      const {first: firstRecord, revision} = data.recorded
      const firstPolicy = policy(firstRecord.behavior)
      const revisionPolicy = policy(revision.behavior)
      const reference = Object.entries(data.references).find(([, behavior]) => behavior === revision.behavior)?.[0]
      body.innerHTML = `<div class="ar-split ar-revision-layout"><div class="ar-revision-copy"><p class="ar-kicker">One setting changed</p>
        <p class="ar-behavior">${num(firstPolicy.timeoutMultiplier)}× <span aria-hidden="true">→</span> ${num(revisionPolicy.timeoutMultiplier)}×</p>
        ${fields(revision.behavior)}
        <div class="ar-revision-ledger">
          <div><span>First repair on lost acknowledgment</span><strong data-tone="${counterSummary.original.status === 'violated' ? 'fail' : 'pass'}">${esc(laneOutcome(counterSummary.original))}</strong></div>
          <div><span>Revised repair on lost acknowledgment</span><strong data-tone="${counterSummary.revised.status === 'violated' ? 'fail' : 'pass'}">${esc(laneOutcome(counterSummary.revised))}</strong></div>
        </div>
        <p>${reference === 'reconcile' ? '<strong>Same behavior as Reconciliation.</strong> It is evaluated once, not ranked as an extra contender.' : ''}</p>
        <p class="ar-note">The timing still depends on a successful lookup and enough time left before the deadline.</p></div>${narrative(revision)}</div>`
    } else {
      this.disposeChapter = mountTrial(body, {data, getSuite: id => this.getSuite(id),
        inspect: (caseId, expected) => this.caseWorker.run('case', {data, caseId, expected}),
        cancelCase: () => this.caseWorker.cancel()})
    }
    if (focus) panel.querySelector('h2').focus()
  }
}

customElements.define('cascade-ai-repair', AIRepair)
