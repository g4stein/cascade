export class LabWorkerClient {
  #worker = null
  #id = 0
  #reject = null

  cancel(message = 'Run superseded') {
    if (this.#worker) {
      this.#worker.terminate()
      this.#worker = null
    }
    if (this.#reject) {
      const reject = this.#reject
      this.#reject = null
      reject(new Error(message))
    }
  }

  run(type, payload) {
    this.cancel()
    const id = ++this.#id
    const worker = new Worker(new URL('./lab-worker.mjs', import.meta.url), {type: 'module'})
    this.#worker = worker
    return new Promise((resolve, reject) => {
      this.#reject = reject
      const timer = setTimeout(() => {
        this.cancel('The lab exceeded its 60 second execution budget')
      }, 60_000)
      worker.onmessage = ({data}) => {
        if (data.id !== id) return
        clearTimeout(timer)
        worker.terminate()
        if (this.#worker === worker) this.#worker = null
        this.#reject = null
        if (data.error) reject(new Error(data.error.message))
        else resolve(data.result)
      }
      worker.onerror = event => {
        clearTimeout(timer)
        worker.terminate()
        if (this.#worker === worker) this.#worker = null
        this.#reject = null
        reject(new Error(event.message || 'Simulation worker failed'))
      }
      worker.postMessage({id, type, payload})
    })
  }

  dispose() { this.cancel('Application closed') }
}
