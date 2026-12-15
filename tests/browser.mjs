import {chromium} from 'playwright'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const baseURL = process.env.CASCADE_URL ?? 'http://127.0.0.1:4173/'
const output = new URL('../test-results/', import.meta.url)
await mkdir(output, {recursive: true})
const browser = await chromium.launch({headless: true})
const context = await browser.newContext({viewport: {width: 1366, height: 768}})
const page = await context.newPage()
const errors = []
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
page.on('pageerror', error => errors.push(error.message))
const shot = async name => page.screenshot({path: fileURLToPath(new URL(name, output))})
const fullShot = async name => page.screenshot({path: fileURLToPath(new URL(name, output)), fullPage: true})
const replayScript = fileURLToPath(new URL('../lab/replay.mjs', import.meta.url))

try {
  await page.goto(baseURL, {waitUntil: 'networkidle'})
  await page.getByRole('heading', {name: /The last ticket/i}).waitFor()
  await page.locator('.receipt').first().waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})

  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await page.getByRole('button', {name: 'Restart'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 0)
  assert.match(await page.locator('#incident-outcome').innerText(), /Ready|Payment in flight/)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('01-light-start.png')
  await fullShot('01-light-start-full.png')

  await page.getByRole('button', {name: 'Final event'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  const duplicateText = await page.locator('#incident-outcome').innerText()
  assert.match(duplicateText, /Charged twice/)
  assert.match(duplicateText, /1 ticket · \$50\.00 USD paid · 2 charges/)
  assert.equal(await page.locator('.full-run-badge.fail').count(), 1)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('02-light-duplicate.png')

  await page.locator('#timeline-range').fill('500')
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 1)
  await page.getByRole('button', {name: 'Final event'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)

  await page.getByRole('button', {name: 'Switch to dark theme'}).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('03-desktop-dark.png')
  await fullShot('03-desktop-dark-full.png')

  await page.reload()
  await page.locator('.receipt').first().waitFor({timeout: 15_000})
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await page.getByRole('button', {name: 'Switch to light theme'}).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.reload()
  await page.locator('.receipt').first().waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  assert.equal(await page.evaluate(() => localStorage.getItem('cascade-theme')), 'light')
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})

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

  await page.getByRole('button', {name: 'THEATER'}).click()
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
  await page.getByRole('button', {name: 'THEATER'}).click()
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
  assert.ok(mobile.overflow <= 1)
  await page.waitForTimeout(350)
  await shot('07-mobile-light.png')
  await fullShot('07-mobile-light-full.png')
  await page.getByRole('button', {name: 'Switch to dark theme'}).click()
  await page.waitForTimeout(350)
  await shot('08-mobile-dark.png')
  await fullShot('08-mobile-dark-full.png')
  await page.getByRole('button', {name: 'Switch to light theme'}).click()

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
    measurements.push({width, height, ...result})
  }

  assert.deepEqual(errors, [])
  console.log('Browser automation passed: light/dark, routes, drawer, current frame, playback, frontier, report, mobile')
  console.log('TIMELINE_MEASUREMENTS', JSON.stringify(measurements))
  console.log(`Screenshots: ${output.pathname}`)
} finally {
  await browser.close()
}
