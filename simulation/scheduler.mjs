export const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
export const compare = (a, b) => a.virtualMs - b.virtualMs || a.priority - b.priority ||
  a.insertion - b.insertion

export class Scheduler {
  #heap = []
  #cursor = null
  #sequence = 0
  get size() { return this.#heap.length }
  get current() { return this.#cursor }

  schedule(virtualMs, priority, type, entityId = null, parentEventId = null, data = null) {
    if (!integer(virtualMs, 0, Number.MAX_SAFE_INTEGER) || !integer(priority, 0, 255) ||
        typeof type !== 'string' || !type) throw new Error('Invalid scheduled event')
    const task = Object.freeze({virtualMs, priority, type, entityId, parentEventId, data,
      insertion: this.#sequence})
    if (this.#cursor && compare(task, this.#cursor) < 0) throw new Error('Cannot schedule into the past')
    this.#sequence++
    const heap = this.#heap
    let i = heap.length
    heap.push(task)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (compare(task, heap[p]) >= 0) break
      heap[i] = heap[p]
      i = p
    }
    heap[i] = task
  }

  peek() { return this.#heap[0] }

  next() {
    const heap = this.#heap
    if (!heap.length) return undefined
    const first = heap[0]
    const last = heap.pop()
    if (heap.length) {
      let i = 0
      while (i * 2 + 1 < heap.length) {
        let c = i * 2 + 1
        if (c + 1 < heap.length && compare(heap[c + 1], heap[c]) < 0) c++
        if (compare(last, heap[c]) <= 0) break
        heap[i] = heap[c]
        i = c
      }
      heap[i] = last
    }
    return (this.#cursor = first)
  }
}
