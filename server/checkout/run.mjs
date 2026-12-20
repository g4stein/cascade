import {Worker} from 'node:worker_threads'
import {performance} from 'node:perf_hooks'
import {validateCheckoutScenario} from './scenario.mjs'

// Watchdog for accidentally blocking local code; this is NOT a sandbox.
export async function runCheckouts(moduleUrl, scenarios, {trace = false, wallLimitMs = 10_000} = {}) {
  const inputs = scenarios.map(validateCheckoutScenario)
  const started = performance.now()
  const runs = []
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
    env: {}, execArgv: [],
    workerData: {moduleUrl: String(moduleUrl), scenarios: inputs, trace}
  })
  let watchdog
  let error
  try {
    error = await new Promise(resolve => {
      watchdog = setTimeout(() => resolve({kind: 'resource-limit', message: 'Worker wall-clock watchdog expired'}), wallLimitMs)
      worker.on('message', message => {
        if (message.run) runs.push(message.run)
        if (message.error) resolve(message.error)
        if (message.done) resolve(runs.length === inputs.length ? null :
          {kind: 'worker-error', message: 'Worker did not report every execution'})
      })
      worker.on('error', () => resolve({kind: 'worker-error', message: 'Checkout worker crashed'}))
      worker.on('exit', () => resolve({kind: 'worker-error', message: 'Checkout worker exited before completion'}))
    })
  } finally {
    clearTimeout(watchdog)
    await worker.terminate()
  }
  const status = error || runs.some(run => run.status === 'invalid') ? 'invalid' :
    runs.some(run => run.status === 'fail') ? 'fail' : 'pass'
  return {schemaVersion: 1, status, error, plannedExecutions: inputs.length, executions: runs.length,
    elapsedMs: performance.now() - started, runs}
}

export const exitCode = status => ({pass: 0, fail: 1, invalid: 2})[status] ?? 2
