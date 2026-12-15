import {renderScene} from './scene.mjs'

const supports3D = props => props.scenario?.id === 'last-ticket' &&
  props.scenario.buyerCount === 1 && props.scenario.seatCount === 1

export class StageController {
  #container = null
  #observer = null
  #props = null
  #three = null
  #token = 0
  #pending = false
  #svg = null

  mount(container, props) {
    if (!container) return
    if (container !== this.#container) {
      this.dispose()
      this.#container = container
      this.#observer = new ResizeObserver(() => this.resize())
      this.#observer.observe(container)
    }
    this.update(props)
    this.#syncControls()
  }

  update(props) {
    const modeChanged = !this.#props || props.renderer !== this.#props.renderer ||
      supports3D(props) !== supports3D(this.#props)
    this.#props = props
    if (!this.#container) return
    if (props.renderer === 'svg' || !supports3D(props)) {
      if (this.#three || this.#pending) this.#stop3D()
      this.#renderFallback()
      this.#container.dataset.renderer = 'svg'
    } else if (!this.#three) {
      this.#renderFallback()
      if (!this.#pending) this.#start3D()
    } else {
      try {
        this.#updateThree()
      } catch {
        this.#fallback('three-render-failed')
      }
    }
    if (modeChanged) this.#syncControls()
  }

  #updateThree() {
    const props = this.#props
    this.#three.update({events: props.visibleEvents, time: props.playbackState.virtualMs,
      dark: props.theme === 'dark', scenario: props.scenario})
  }

  #syncControls() {
    const frame = this.#container.parentElement
    for (const button of frame.querySelectorAll('[data-action="stage-rotate"], [data-action="stage-reset"]')) {
      button.disabled = this.#container.dataset.renderer !== 'three'
    }
    const toggle = frame.querySelector('[data-action="toggle-renderer"]')
    if (toggle) toggle.disabled = !supports3D(this.#props)
  }

  #renderFallback() {
    if (!this.#container) return
    const next = renderScene(this.#props)
    const current = this.#container.querySelector(':scope > svg')
    if (!current || this.#svg !== next) {
      const focusId = current?.contains(document.activeElement) ? document.activeElement.dataset.eventId : null
      current?.remove()
      this.#container.insertAdjacentHTML('afterbegin', next)
      this.#svg = next
      if (focusId) [...this.#container.querySelectorAll('svg [data-event-id]')]
        .find(node => node.dataset.eventId === focusId)?.focus({preventScroll: true})
    }
  }

  #start3D() {
    const token = ++this.#token
    const host = this.#container
    if (!host) return
    this.#pending = true
    host.dataset.renderer = 'svg'
    import('./orpheum3d.mjs').then(({mountTheater}) => {
      if (token !== this.#token) return
      this.#pending = false
      try {
        this.#three = mountTheater(host, {
          onLost: () => {
            if (token === this.#token) this.#fallback('webgl-context-lost')
          },
          onReady: () => {
            if (token !== this.#token) return
            host.dataset.renderer = 'three'
            host.querySelector(':scope > svg')?.remove()
            this.#syncControls()
          }
        })
        this.#updateThree()
        this.#three?.resize()
      } catch {
        this.#fallback('three-initialization-failed')
      }
    }).catch(() => {
      if (token === this.#token) this.#fallback('three-import-failed')
    })
  }

  #fallback(reason) {
    this.#stop3D()
    this.#container.dataset.renderer = 'svg'
    this.#renderFallback()
    this.#syncControls()
    this.#container.dispatchEvent(new CustomEvent('stage-fallback', {bubbles: true, detail: {reason}}))
  }

  #stop3D() {
    this.#token++
    this.#pending = false
    this.#three?.dispose?.()
    this.#three = null
  }

  #cameraAction(run) {
    if (!this.#three) return
    try { run(this.#three) } catch { this.#fallback('three-render-failed') }
  }

  resetView() { this.#cameraAction(three => three.reset()) }
  rotateView(delta) { this.#cameraAction(three => three.rotate(delta)) }

  resize() {
    if (!this.#container) return
    const bounds = this.#container.getBoundingClientRect()
    this.#container.dataset.width = Math.max(0, Math.round(bounds.width))
    this.#container.dataset.height = Math.max(0, Math.round(bounds.height))
    this.#cameraAction(three => three.resize())
  }

  dispose() {
    this.#stop3D()
    this.#observer?.disconnect()
    this.#observer = null
    this.#container = null
    this.#props = null
    this.#svg = null
  }
}
