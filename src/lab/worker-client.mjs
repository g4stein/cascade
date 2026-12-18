export class LabWorkerClient {
  #worker = null
  #id = 0
  #reject = null
  #timer = null

  constructor(createWorker = () => new Worker(new URL('./lab-worker.mjs', import.meta.url), {type: 'module'})) {
    this.createWorker = createWorker
  }

  cancel(message = 'Run superseded') {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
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

  run(type, payload, onProgress) {
    this.cancel()
    const id = ++this.#id
    const worker = this.createWorker()
    this.#worker = worker
    return new Promise((resolve, reject) => {
      this.#reject = reject
      const timer = setTimeout(() => {
        this.cancel('The lab exceeded its 60 second execution budget')
      }, 60_000)
      this.#timer = timer
      worker.onmessage = ({data}) => {
        if (data.id !== id) return
        if (data.progress !== undefined) {
          onProgress?.(data.progress)
          return
        }
        clearTimeout(timer)
        this.#timer = null
        worker.terminate()
        if (this.#worker === worker) this.#worker = null
        this.#reject = null
        if (data.error) reject(new Error(data.error.message))
        else resolve(data.result)
      }
      worker.onerror = event => {
        clearTimeout(timer)
        this.#timer = null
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
