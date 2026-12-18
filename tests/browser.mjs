import {testAIRepair} from './browser-ai.mjs'
import {chromium} from 'playwright'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {resolve, sep} from 'node:path'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const baseURL = process.env.CASCADE_URL ?? 'http://127.0.0.1:4173/'
const output = process.env.CASCADE_BROWSER_ARTIFACT_DIR ?
  pathToFileURL(resolve(process.env.CASCADE_BROWSER_ARTIFACT_DIR) + sep) : new URL('../test-results/', import.meta.url)
await mkdir(output, {recursive: true})
const phase5a = new URL('phase-5a/', output)
await mkdir(phase5a, {recursive: true})
const browser = await chromium.launch({headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist']})
const browserVersion = browser.version()
const context = await browser.newContext({viewport: {width: 1366, height: 768}})
const page = await context.newPage()
const errors = []
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
page.on('pageerror', error => errors.push(error.message))
const shot = async name => page.screenshot({path: fileURLToPath(new URL(name, output))})
const fullShot = async name => page.screenshot({path: fileURLToPath(new URL(name, output)), fullPage: true})
const replayScript = fileURLToPath(new URL('../lab/replay.mjs', import.meta.url))
const runVersion = async () => page.locator('.incident-view').getAttribute('data-run-version')
const waitForRun = async version => page.waitForFunction(before => {
  const view = document.querySelector('.incident-view')
  return view && view.dataset.runVersion !== before && view.dataset.loading === 'false'
}, version, {timeout: 20_000})

try {
  const pageStart = performance.now()
  await page.goto(baseURL, {waitUntil: 'networkidle'})
  await page.getByRole('heading', {name: /The last ticket/i}).waitFor()
  await page.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  const first3DFrameMs = performance.now() - pageStart
  assert.equal(await page.locator('#scene-panel canvas').count(), 1)
  assert.equal(await page.locator('.receipt-button').count(), 0)
  assert.match(await page.locator('.incident-lede p').innerText(), /A 1,000 ms timeout\./)
  assert.doesNotMatch(await page.locator('.incident-lede p').innerText(), /Two charges/)
  assert.doesNotMatch(await page.locator('#incident-outcome').innerText(), /Charged twice/)
  const firstGeometry = await page.locator('#scene-panel').evaluate(element => ({
    drawCalls: Number(element.dataset.drawCalls),
    triangles: Number(element.dataset.triangles),
    renderMs: Number(element.dataset.renderMs),
    canvasWidth: element.querySelector('canvas')?.width ?? 0,
    canvasHeight: element.querySelector('canvas')?.height ?? 0
  }))
  assert.ok(firstGeometry.drawCalls > 0, 'WebGL draw calls were not recorded')
  assert.ok(firstGeometry.triangles > 1000, 'WebGL geometry was not rendered')
  assert.ok(firstGeometry.canvasWidth > 0 && firstGeometry.canvasHeight > 0)

  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('01-light-start.png')
  await fullShot('01-light-start-full.png')

  await page.setViewportSize({width: 1672, height: 941})
  await page.waitForTimeout(500)
  await shot('09-3d-1672-start.png')
  await page.setViewportSize({width: 1280, height: 720})
  await page.waitForTimeout(300)
  const resizedCanvas = await page.locator('#scene-panel canvas').evaluate(canvas => ({
    width: canvas.width, height: canvas.height,
    clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight
  }))
  assert.ok(resizedCanvas.width > 900 && resizedCanvas.height > 400)
  await page.setViewportSize({width: 1366, height: 768})
  await page.waitForTimeout(250)

  await page.getByRole('button', {name: /PLAY INCIDENT/}).click()
  await page.getByRole('button', {name: 'Pause'}).waitFor()
  const transport = await page.locator('.play-button').elementHandle()
  const frameTiming = await page.evaluate(() => new Promise(resolve => {
    const samples = []
    let previous = performance.now()
    const tick = now => {
      samples.push(now - previous)
      previous = now
      if (samples.length < 45) requestAnimationFrame(tick)
      else {
        samples.sort((a, b) => a - b)
        resolve({p50: samples[Math.floor(samples.length * .5)], p95: samples[Math.floor(samples.length * .95)]})
      }
    }
    requestAnimationFrame(tick)
  }))
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})
  assert.equal(await transport.evaluate(element => element.isConnected), true)
  await page.locator('#timeline-range').fill('1100')
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 2)
  const duplicateText = await page.locator('#incident-outcome').innerText()
  assert.match(duplicateText, /Charged twice/)
  assert.match(duplicateText, /1 ticket · \$50\.00 USD paid · 2 charges/)
  assert.equal(await page.locator('.receipt-button.duplicate').count(), 1)
  assert.doesNotMatch(await page.locator('.incident-lede p').innerText(), /Two charges/)
  const firstReceipt = await page.locator('.receipt-button').first().elementHandle()
  assert.equal(await page.locator('.full-run-badge.fail').count(), 1)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('02-light-duplicate.png')
  await page.setViewportSize({width: 1672, height: 941})
  await page.waitForTimeout(450)
  await shot('10-3d-1672-duplicate.png')
  await page.screenshot({path: fileURLToPath(new URL('15-simulator.png', phase5a))})
  await page.setViewportSize({width: 1366, height: 768})

  await page.locator('#timeline-range').fill('500')
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 1)
  assert.equal(await firstReceipt.evaluate(element => element.isConnected), true)
  await page.locator('#timeline-range').fill('1100')
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 2)

  await page.locator('.event-guide button', {hasText: 'Timeout'}).click()
  assert.match(await page.locator('.time-readout span').innerText(), /1,000 ms/)
  await page.locator('.event-guide button', {hasText: 'Confirmation'}).click()
  assert.match(await page.locator('#incident-outcome').innerText(), /0 tickets/)
  await page.getByRole('button', {name: 'Next event'}).click()
  assert.match(await page.locator('#incident-outcome').innerText(), /1 ticket ·/)
  assert.match(await page.locator('.time-readout span').innerText(), /1,001 ms/)
  await page.locator('#timeline-range').fill('1100')
  await page.locator('.event-guide button', {hasText: 'Compare Stable Idempotency'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 1)
  assert.match(await page.locator('#stage-status').innerText(), /reused charge C1/)
  assert.match(await page.locator('#incident-outcome').innerText(), /\$25\.00 USD paid/)
  await page.locator('.event-guide button', {hasText: 'Return to Fresh Key'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 2)

  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelector('.time-readout span')?.textContent === '0 ms')
  await page.keyboard.press('End')
  await page.waitForFunction(() => document.querySelector('.time-readout span')?.textContent === '2,000 ms')
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => document.querySelector('.time-readout span')?.textContent === '1,200 ms')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.time-readout span')?.textContent === '2,000 ms')
  await page.locator('#timeline-range').fill('1100')
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 2)

  const preservedCanvas = await page.locator('#scene-panel canvas').elementHandle()
  await page.locator('.receipt-button').last().click()
  await page.locator('.incident-view.laboratory').waitFor()
  await page.locator('.inspector .event-heading').waitFor()
  assert.equal(await preservedCanvas.evaluate(element => element.isConnected), true)
  assert.equal(await page.locator('.inspector').getAttribute('data-selected-event'), 'E10')
  assert.equal(await page.locator('.nearby-events [data-event-id="E11"]').count(), 0)
  await page.locator('.causal-chain [data-event-id="E6"]').click()
  assert.equal(await page.locator('.inspector').getAttribute('data-selected-event'), 'E6')
  assert.equal(await page.locator('.finding-block').count(), 0)
  assert.equal(await page.evaluate(() => document.activeElement?.matches('.inspector h3')), true)
  await page.locator('#timeline-range').fill('1100')
  await page.locator('.receipt-button').last().click()
  await page.waitForTimeout(400)
  await page.locator('.back-to-stage').click()
  await page.locator('.incident-view.theater').waitFor()
  await page.waitForFunction(() => document.activeElement?.classList.contains('receipt-button'), {timeout: 2_000})

  await page.getByRole('button', {name: 'LAB'}).click()
  await page.locator('.incident-view.laboratory').waitFor()
  for (const ms of [999, 1000, 1001]) {
    const version = await runVersion()
    await page.locator(`.boundary-set button[data-ms="${ms}"]`).click()
    await waitForRun(version)
    const expected = ms < 1001 ? 'Ticket confirmed' : 'Charged twice'
    await page.waitForFunction(text => document.querySelector('#incident-outcome')?.innerText.includes(text),
      expected, {timeout: 15_000})
    await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 15_000})
    await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
      {timeout: 20_000})
    const outcome = await page.locator('#incident-outcome').innerText()
    if (ms < 1001) {
      assert.match(outcome, /Ticket confirmed/)
      assert.match(outcome, /1 ticket · \$25\.00 USD paid · 1 charge/)
    } else {
      assert.match(outcome, /Charged twice/)
      assert.match(outcome, /1 ticket · \$50\.00 USD paid · 2 charges/)
    }
  }

  await page.getByRole('button', {name: 'Use 2D'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'svg')
  assert.equal(await page.locator('#scene-panel canvas').count(), 0)
  await page.waitForTimeout(400)
  await shot('11-2d-fallback.png')
  await page.screenshot({path: fileURLToPath(new URL('16-svg-fallback.png', phase5a))})
  await page.getByRole('button', {name: 'Use 3D'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  await page.locator('#scene-panel canvas').dispatchEvent('webglcontextlost')
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'svg')
  await page.waitForTimeout(400)
  await shot('12-context-loss.png')
  await page.getByRole('button', {name: 'Use 3D'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})

  const gpu = await page.evaluate(() => {
    const canvas = document.querySelector('#scene-panel canvas')
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return {
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl?.getParameter(gl.VENDOR) ?? 'unavailable',
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable'
    }
  })

  await page.getByRole('button', {name: 'Adjust timing'}).click()
  await page.getByRole('checkbox', {name: 'Lost acknowledgment'}).check()
  await page.locator('#drawer-timeoutMs').fill('900')
  const lostVersion = await runVersion()
  await page.getByRole('button', {name: /APPLY & RUN/}).click()
  await waitForRun(lostVersion)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  assert.equal(await page.locator('#scene-panel').getAttribute('data-renderer'), 'three')

  await page.getByRole('button', {name: 'Adjust timing'}).click()
  await page.getByRole('checkbox', {name: 'Lost acknowledgment'}).uncheck()
  await page.getByRole('checkbox', {name: 'Worker restart'}).check()
  const restartVersion = await runVersion()
  await page.getByRole('button', {name: /APPLY & RUN/}).click()
  await waitForRun(restartVersion)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  assert.equal(await page.locator('#scene-panel').getAttribute('data-renderer'), 'three')

  await page.getByRole('button', {name: 'Adjust timing'}).click()
  await page.locator('#drawer-scenario').selectOption('flash-sale')
  const flashVersion = await runVersion()
  await page.getByRole('button', {name: /APPLY & RUN/}).click()
  await waitForRun(flashVersion)
  await page.locator('.aggregate-svg').waitFor({timeout: 20_000})
  assert.equal(await page.locator('#scene-panel').getAttribute('data-renderer'), 'svg')
  assert.equal(await page.locator('.mini-seat').count(), 100)

  await page.reload()
  await page.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})

  await page.getByRole('button', {name: 'Switch to dark theme'}).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('03-desktop-dark.png')
  await fullShot('03-desktop-dark-full.png')

  await page.reload()
  await page.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await page.getByRole('button', {name: 'Switch to light theme'}).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.reload()
  await page.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  assert.equal(await page.evaluate(() => localStorage.getItem('cascade-theme')), 'light')
  await page.getByRole('button', {name: /PLAY INCIDENT/}).click()
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})
  await page.locator('#timeline-range').fill('1100')
  await page.waitForFunction(() => document.querySelectorAll('.receipt-button').length === 2)

  const clockBefore = await page.locator('.time-readout span').innerText()
  await page.getByRole('button', {name: 'LAB'}).click()
  await page.locator('.incident-view.laboratory').waitFor()
  assert.equal(await page.locator('.time-readout span').innerText(), clockBefore)
  assert.equal(await page.locator('#policy-select').inputValue(), 'fresh')
  await page.getByRole('button', {name: 'See why →'}).click()
  await page.locator('.inspector .event-heading').waitFor()
  const clockAfterInspect = await page.locator('.time-readout span').innerText()
  await page.locator('#inspector-slot').scrollIntoViewIfNeeded()
  await shot('04-inspector.png')

  await page.getByRole('button', {name: 'THEATER', exact: true}).click()
  await page.locator('.incident-view.theater').waitFor()
  assert.equal(await page.locator('#inspector-slot').isVisible(), false)
  assert.equal(await page.locator('.time-readout span').innerText(), clockAfterInspect)

  const adjust = page.getByRole('button', {name: 'Adjust timing'})
  await adjust.focus()
  await adjust.click()
  const drawer = page.getByRole('dialog')
  await drawer.waitFor()
  await page.locator('#drawer-confirmationMs').fill('1001')
  await page.keyboard.press('Escape')
  assert.equal(await drawer.count(), 0)
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'open-drawer')

  await page.getByRole('button', {name: 'Repair'}).click()
  await page.locator('.repair-tabs').waitFor()
  assert.match(page.url(), /#repair\/futures/)
  await page.getByText('Four ways to answer a timeout.').waitFor()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('05-comparison.png')
  await page.locator('.repair-tabs button', {hasText: 'Challenges'}).click()
  await page.locator('.challenges-view').waitFor()
  assert.match(page.url(), /#repair\/challenges/)
  await page.getByRole('button', {name: /CHALLENGE THE WINNER/}).click()
  await page.locator('.challenge-matrix').waitFor({timeout: 20_000})
  const firstChallengeRow = await page.locator('.challenge-row').first().innerText()
  assert.match(firstChallengeRow, /Not evaluated — primary execution failed\./)

  await page.getByRole('button', {name: 'Compare'}).click()
  await page.locator('.frontier-chart').waitFor({timeout: 30_000})
  assert.match(page.url(), /#compare/)
  assert.equal(await page.locator('.frontier-table tbody tr').count(), 12)
  await page.getByRole('button', {name: '700 ms', exact: true}).click()
  await page.locator('.frontier-change').waitFor({timeout: 30_000})
  assert.match(await page.locator('.frontier-source').innerText(), /lookup 700 ms/)

  await page.getByRole('button', {name: 'Report'}).click()
  await page.getByText('Receipts for the receipts.').waitFor()
  assert.match(page.url(), /#report/)
  assert.match(await page.locator('.evidence-view').innerText(),
    /Replay recomputes the experiment and compares matching canonical data/)
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('06-report.png')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', {name: /DOWNLOAD EVIDENCE/}).click()
  const download = await downloadPromise
  const evidencePath = fileURLToPath(new URL('phase3-evidence.json', output))
  await download.saveAs(evidencePath)
  assert.equal(await page.locator('.command-block').first().innerText(),
    `node lab/replay.mjs "./${download.suggestedFilename()}"`)
  const replay = spawnSync(process.execPath, [replayScript, evidencePath], {encoding: 'utf8'})
  assert.equal(replay.status, 0, replay.stderr || replay.stdout)

  await page.setViewportSize({width: 390, height: 844})
  await page.getByRole('button', {name: 'Simulate'}).click()
  await page.locator('.incident-view').waitFor()
  await page.getByRole('button', {name: 'THEATER', exact: true}).click()
  await page.locator('.incident-view.theater').waitFor()
  const mobile = await page.evaluate(() => {
    const rect = selector => {
      const bounds = document.querySelector(selector).getBoundingClientRect()
      return {top: bounds.top, bottom: bounds.bottom}
    }
    return {action: rect('.primary-action'), scene: rect('#scene-panel'), outcome: rect('#incident-outcome'),
      timeline: rect('.timeline'), overflow: document.documentElement.scrollWidth - innerWidth}
  })
  assert.ok(mobile.action.bottom < 844)
  assert.ok(mobile.scene.top < 844 && mobile.outcome.bottom < 844)
  assert.ok(mobile.timeline.top < 844)
  assert.ok(mobile.timeline.bottom <= 845)
  assert.ok(mobile.overflow <= 1)
  await page.waitForTimeout(350)
  await shot('07-mobile-light.png')
  await page.screenshot({path: fileURLToPath(new URL('17-mobile-simulator.png', phase5a))})
  await fullShot('07-mobile-light-full.png')
  await page.getByRole('button', {name: 'Switch to dark theme'}).click()
  await page.waitForTimeout(350)
  await shot('08-mobile-dark.png')
  await fullShot('08-mobile-dark-full.png')
  await page.getByRole('button', {name: 'Switch to light theme'}).click()
  await page.getByRole('button', {name: 'Use 2D'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'svg')
  await page.waitForTimeout(350)
  await page.screenshot({path: fileURLToPath(new URL('18-mobile-svg-fallback.png', phase5a))})
  await page.getByRole('button', {name: 'Use 3D'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})

  const measurements = []
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [768, 1024], [390, 844], [360, 800]]) {
    await page.setViewportSize({width, height})
    await page.getByRole('button', {name: 'Simulate'}).click()
    await page.locator('.incident-view').waitFor()
    const result = await page.evaluate(() => {
      const rect = selector => {
        const bounds = document.querySelector(selector).getBoundingClientRect()
        return {top: +bounds.top.toFixed(1), bottom: +bounds.bottom.toFixed(1)}
      }
      return {scene: rect('#scene-panel'), timeline: rect('.timeline'),
        overflow: document.documentElement.scrollWidth - innerWidth}
    })
    assert.ok(result.overflow <= 1, `${width}×${height} overflows`)
    assert.ok(result.timeline.bottom <= height + 1, `${width}×${height} timeline leaves the first screen`)
    measurements.push({width, height, ...result})
  }

  await page.setViewportSize({width: 1366, height: 768})
  await page.getByRole('button', {name: 'Report'}).click()
  await page.getByRole('button', {name: 'Simulate'}).click()
  await page.getByRole('button', {name: 'Report'}).click()
  await page.getByRole('button', {name: 'Simulate'}).click()
  await page.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  assert.equal(await page.locator('#scene-panel canvas').count(), 1)

  await page.evaluate(() => { document.body.style.zoom = '2' })
  assert.equal(await page.locator('.primary-action').count(), 1)
  assert.equal(await page.locator('#timeline-range').count(), 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1))
  await page.evaluate(() => { document.body.style.zoom = '' })

  const reducedContext = await browser.newContext({viewport: {width: 1366, height: 768}, reducedMotion: 'reduce'})
  const reducedPage = await reducedContext.newPage()
  await reducedPage.goto(baseURL, {waitUntil: 'networkidle'})
  await reducedPage.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  assert.equal(await reducedPage.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true)
  assert.match(await reducedPage.locator('.time-readout span').innerText(), /0 ms/)
  assert.equal(await reducedPage.locator('.receipt-button').count(), 0)
  await reducedContext.close()

  const staleContext = await browser.newContext({viewport: {width: 1366, height: 768}})
  const stalePage = await staleContext.newPage()
  const staleErrors = []
  stalePage.on('pageerror', error => staleErrors.push(error.message))
  await stalePage.route(/orpheum3d-.*\.js$/, async route => {
    await new Promise(resolve => setTimeout(resolve, 1200))
    await route.continue()
  })
  await stalePage.goto(baseURL, {waitUntil: 'domcontentloaded'})
  await stalePage.getByRole('button', {name: /PLAY INCIDENT/}).waitFor({timeout: 15_000})
  await stalePage.getByRole('button', {name: 'Repair'}).click()
  await stalePage.waitForTimeout(1600)
  assert.equal(await stalePage.locator('#scene-panel canvas').count(), 0)
  await stalePage.getByRole('button', {name: 'Simulate'}).click()
  await stalePage.waitForFunction(() => document.querySelector('#scene-panel')?.dataset.renderer === 'three',
    {timeout: 20_000})
  assert.equal(await stalePage.locator('#scene-panel canvas').count(), 1)
  assert.deepEqual(staleErrors, [])
  await staleContext.close()

  await testAIRepair(browser, baseURL, output)
  assert.deepEqual(errors, [])
  console.log('Browser automation passed: light/dark, routes, drawer, current frame, playback, frontier, report, mobile')
  console.log(`TIME_TO_FIRST_3D_MS=${first3DFrameMs.toFixed(1)}`)
  console.log(`PLAYBACK_FRAME_P50_MS=${frameTiming.p50.toFixed(2)}`)
  console.log(`PLAYBACK_FRAME_P95_MS=${frameTiming.p95.toFixed(2)}`)
  console.log(`WEBGL_DRAW_CALLS=${firstGeometry.drawCalls}`)
  console.log(`WEBGL_TRIANGLES=${firstGeometry.triangles}`)
  console.log(`WEBGL_RENDER_MS=${firstGeometry.renderMs.toFixed(2)}`)
  console.log(`WEBGL_VENDOR=${gpu.vendor}`)
  console.log(`WEBGL_RENDERER=${gpu.renderer}`)
  console.log(`BROWSER=${browserVersion}`)
  console.log('TIMELINE_MEASUREMENTS', JSON.stringify(measurements))
  console.log(`Screenshots: ${output.pathname}`)
} finally {
  await browser.close()
}
