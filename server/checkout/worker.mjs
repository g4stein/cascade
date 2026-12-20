import {parentPort, workerData} from 'node:worker_threads'
import {performance} from 'node:perf_hooks'
import {assertAdapter, executeCheckout} from './harness.mjs'
import {verifyCheckout} from './verify.mjs'

let adapter
try {
  adapter = await import(workerData.moduleUrl)
} catch {
  parentPort.postMessage({error: {kind: 'adapter-load', message: 'Could not import the checkout module'}})
}
if (adapter) {
  try {
    assertAdapter(adapter)
  } catch (error) {
    parentPort.postMessage({error: {kind: 'incompatible-adapter', message: error.message}})
    adapter = null
  }
}
if (adapter) {
  for (const scenario of workerData.scenarios) {
    const started = performance.now()
    const execution = executeCheckout(scenario, adapter)
    const {ledger, ...verdict} = verifyCheckout(scenario, execution)
    parentPort.postMessage({run: {scenario, ...verdict, elapsedMs: performance.now() - started,
      ...(workerData.trace ? {ledger, events: execution.events} : {})}})
  }
  parentPort.postMessage({done: true})
}
