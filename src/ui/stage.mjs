import {renderScene} from './scene.mjs'

const supports3D = props => props.scenario?.id === 'last-ticket' &&
  props.scenario.buyerCount === 1 && props.scenario.seatCount === 1

export class StageController {
  #container = null
  #observer = null
  #props = null
  #three = null
  #token = 0

  mount(container, props) {
    if (!container) return
    if (container !== this.#container) {
      this.dispose()
      this.#container = container
      this.#observer = new ResizeObserver(() => this.resize())
      this.#observer.observe(container)
    }
    this.update(props)
  }

  update(props) {
    this.#props = props
    if (!this.#container) return
    if (props.renderer === 'svg' || !supports3D(props)) {
      this.#stop3D()
      this.#renderFallback()
      this.#container.dataset.renderer = 'svg'
      return
    }
    if (!this.#three) {
      this.#renderFallback()
      this.#start3D()
    } else {
      this.#three.update({events: props.visibleEvents, time: props.playbackState.virtualMs,
        dark: props.theme === 'dark', scenario: props.scenario})
    }
  }

  #renderFallback() {
    if (!this.#container) return
    const next = renderScene(this.#props)
    const current = this.#container.querySelector(':scope > svg')
    if (!current || current.outerHTML !== next) {
      this.#container.querySelectorAll(':scope > svg').forEach(node => node.remove())
      this.#container.insertAdjacentHTML('afterbegin', next)
    }
  }

  #start3D() {
    const token = ++this.#token
    const host = this.#container
    if (!host) return
    import('./orpheum3d.mjs').then(({mountTheater}) => {
      if (token !== this.#token || host !== this.#container || this.#props?.renderer === 'svg') return
      let instance = null
      try {
        instance = mountTheater(host, {
          onLost: () => {
            if (token !== this.#token) return
            this.#three = null
            instance?.dispose?.()
            instance = null
            host.dataset.renderer = 'svg'
            this.#renderFallback()
            host.dispatchEvent(new CustomEvent('stage-fallback', {bubbles: true,
              detail: {reason: 'webgl-context-lost'}}))
          },
          onReady: () => {
            if (token !== this.#token) return
            host.dataset.renderer = 'three'
            host.querySelectorAll(':scope > svg').forEach(node => { node.style.display = 'none' })
          }
        })
        this.#three = instance
        instance.update({events: this.#props.visibleEvents, time: this.#props.playbackState.virtualMs,
          dark: this.#props.theme === 'dark', scenario: this.#props.scenario})
        instance.resize()
      } catch {
        host.dataset.renderer = 'svg'
        this.#renderFallback()
        host.dispatchEvent(new CustomEvent('stage-fallback', {bubbles: true,
          detail: {reason: 'three-initialization-failed'}}))
      }
    }).catch(() => {
      if (host === this.#container) {
        host.dataset.renderer = 'svg'
        this.#renderFallback()
        host.dispatchEvent(new CustomEvent('stage-fallback', {bubbles: true,
          detail: {reason: 'three-import-failed'}}))
      }
    })
  }

  #stop3D() {
    this.#token++
    this.#three?.dispose?.()
    this.#three = null
  }

  resetView() { this.#three?.reset?.() }
  rotateView(delta) { this.#three?.rotate?.(delta) }

  resize() {
    if (!this.#container) return
    const bounds = this.#container.getBoundingClientRect()
    this.#container.dataset.width = Math.max(0, Math.round(bounds.width))
    this.#container.dataset.height = Math.max(0, Math.round(bounds.height))
    this.#three?.resize?.()
  }

  dispose() {
    this.#stop3D()
    this.#observer?.disconnect()
    this.#observer = null
    this.#container = null
    this.#props = null
  }
}
