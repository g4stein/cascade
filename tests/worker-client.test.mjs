import {test} from 'node:test'
import assert from 'node:assert/strict'
import {LabWorkerClient} from '../src/lab/worker-client.mjs'

test('starting a new worker request rejects and terminates stale work', async () => {
  const instances = []
  class FakeWorker {
    constructor() { this.terminated = false; this.message = null; instances.push(this) }
    postMessage(message) { this.message = message }
    terminate() { this.terminated = true }
  }
  const original = globalThis.Worker
  globalThis.Worker = FakeWorker
  try {
    const client = new LabWorkerClient()
    const first = client.run('compare', {value: 1})
    const staleRejection = assert.rejects(first, /superseded/)
    const second = client.run('compare', {value: 2})
    assert.equal(instances[0].terminated, true)
    assert.equal(instances[1].message.payload.value, 2)
    instances[1].onmessage({data: {id: instances[1].message.id, result: {value: 'fresh'}}})
    assert.deepEqual(await second, {value: 'fresh'})
    await staleRejection
  } finally {
    globalThis.Worker = original
  }
})
