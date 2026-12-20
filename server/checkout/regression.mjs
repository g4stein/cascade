import {relative, dirname, isAbsolute, resolve, sep} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {exact} from '../../scenarios/schema.mjs'
import {validateCheckoutScenario} from './scenario.mjs'

export function freezeFailure(run) {
  return {schemaVersion: 1, scenario: run.scenario, observedChecks: [...new Set(run.findings.map(f => f.check))]}
}

export function readFailure(value) {
  if (!exact(value, ['schemaVersion', 'scenario', 'observedChecks']) || value.schemaVersion !== 1 ||
      !Array.isArray(value.observedChecks) || !value.observedChecks.length || value.observedChecks.length > 16 ||
      !value.observedChecks.every(check => typeof check === 'string' && /^[A-Za-z]{1,32}$/.test(check)))
    throw new Error('Invalid checkout counterexample file')
  return {...value, scenario: validateCheckoutScenario(value.scenario)}
}

function reference(output, file) {
  const path = relative(dirname(resolve(output)), file)
  return isAbsolute(path) ? pathToFileURL(file).href :
    `./${path.split(sep).map(encodeURIComponent).join('/')}`
}

export function checkoutRegressionSource(output, checkoutFile, frozen) {
  const {scenario, observedChecks} = readFailure(frozen)
  const runner = reference(output, fileURLToPath(new URL('./run.mjs', import.meta.url)))
  const adapter = reference(output, resolve(checkoutFile))
  return `// CASCADE developer regression. Historical findings: ${observedChecks.join(', ')}.
// This test requires correct behavior; it does not expect the historical failure.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {runCheckouts} from ${JSON.stringify(runner)}
const scenario = ${JSON.stringify(scenario, null, 2)}
const override = process.env.CASCADE_CHECKOUT_MODULE
const checkout = override ? pathToFileURL(resolve(override)) : new URL(${JSON.stringify(adapter)}, import.meta.url)
test('checkout must preserve business guarantees on the frozen scenario', async () => {
  const report = await runCheckouts(checkout, [scenario], {trace: true})
  const run = report.runs[0]
  const details = run?.findings.map(f => f.check + ': ' + f.explanation).join('; ')
  console.log(\`CASCADE regression: \${report.executions} execution, \${report.elapsedMs.toFixed(2)} ms wall-clock\`)
  assert.equal(report.status, 'pass', details || run?.reason?.message || report.error?.message)
})
`
}
