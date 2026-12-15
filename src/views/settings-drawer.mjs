import {escapeHtml} from '../ui/format.mjs'

const scenarios = [
  ['last-ticket', 'Last Ticket · late acknowledgment'],
  ['healthy', 'Healthy checkout'],
  ['lost', 'Lost acknowledgment'],
  ['restart', 'Worker restart'],
  ['slow-lookup', 'Slow reconciliation lookup'],
  ['decline', 'Permanent decline'],
  ['contention', 'One seat · two buyers'],
  ['flash-sale', 'Flash sale · 1,000 buyers']
]

const field = (id, label, value, min, max, suffix = 'ms') => `
  <label class="drawer-field"><span>${label}</span>
    <span class="input-wrap"><input id="drawer-${id}" data-drawer-config="${id}" type="number"
      min="${min}" max="${max}" step="1" value="${value}"><small>${suffix}</small></span>
  </label>`

export function renderSettingsDrawer({open, config, title = 'Adjust experiment'}) {
  if (!open) return ''
  return `<div class="drawer-backdrop" data-action="close-drawer"></div>
  <aside class="settings-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" id="settings-drawer">
    <header><div><span>CONTROLLED ENVIRONMENT</span><h2 id="drawer-title">${escapeHtml(title)}</h2></div>
      <button class="icon-button" id="drawer-close" data-action="close-drawer" aria-label="Close settings">×</button></header>
    <form id="settings-form" novalidate>
      <label class="drawer-field"><span>SCENARIO</span>
        <select id="drawer-scenario" data-drawer-config="scenario">
          ${scenarios.map(([id, name]) => `<option value="${id}" ${id === config.scenario ? 'selected' : ''}>${name}</option>`).join('')}
        </select></label>
      ${field('confirmationMs', 'CONFIRMATION', config.confirmationMs, 100, 3000)}
      ${field('timeoutMs', 'CLIENT TIMEOUT', config.timeoutMs, 200, 4000)}
      ${field('lookupMs', 'LOOKUP LATENCY', config.lookupMs, 0, 3000)}
      ${field('seed', 'SEED', config.seed, 0, 4294967295, '32-bit')}
      <fieldset class="drawer-toggles"><legend>FAULTS</legend>
        <label><input data-drawer-config="lost" type="checkbox" ${config.lost ? 'checked' : ''}> Lost acknowledgment</label>
        <label><input data-drawer-config="restart" type="checkbox" ${config.restart ? 'checked' : ''}> Worker restart</label>
      </fieldset>
      <p>Apply creates a new deterministic run. Virtual milliseconds are simulated time.</p>
      <div class="drawer-actions"><button type="button" class="secondary-action" data-action="close-drawer">CANCEL</button>
        <button type="submit" id="drawer-apply" class="primary-action"><span>APPLY &amp; RUN</span><small>Deterministic execution</small></button></div>
    </form>
  </aside>`
}
