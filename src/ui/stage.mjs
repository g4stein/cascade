import {renderScene} from './scene.mjs'

// Mount once per app render; update without replacing the stage insertion point.
export class StageController {
  #container = null
  #observer = null
  #props = null

  mount(container, props) {
    if (!container || container === this.#container) return
    this.dispose()
    this.#container = container
    this.#props = props
    container.innerHTML = renderScene(props)
    container.dataset.renderer = 'svg'
    this.#observer = new ResizeObserver(() => this.resize())
    this.#observer.observe(container)
  }

  update(props) {
    this.#props = props
    if (!this.#container) return
    const next = renderScene(props)
    const current = this.#container.firstElementChild
    if (current && current.outerHTML === next) return
    this.#container.replaceChildren()
    this.#container.innerHTML = next
  }

  resize() {
    if (!this.#container) return
    const bounds = this.#container.getBoundingClientRect()
    this.#container.dataset.width = Math.max(0, Math.round(bounds.width))
    this.#container.dataset.height = Math.max(0, Math.round(bounds.height))
  }

  dispose() {
    this.#observer?.disconnect()
    this.#observer = null
    this.#container = null
    this.#props = null
  }
}
