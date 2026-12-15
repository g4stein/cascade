import {chromium} from 'playwright'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const baseURL = process.env.CASCADE_URL ?? 'http://127.0.0.1:4173/'
const output = new URL('../test-results/', import.meta.url)
await mkdir(output, {recursive: true})
const browser = await chromium.launch({headless: true})
const page = await browser.newPage({viewport: {width: 1366, height: 768}})
const errors = []
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text())
})
page.on('pageerror', error => errors.push(error.message))
const shot = async name => page.screenshot({path: fileURLToPath(new URL(name, output))})
const fullShot = async name => page.screenshot({path: fileURLToPath(new URL(name, output)), fullPage: true})
const replayScript = fileURLToPath(new URL('../lab/replay.mjs', import.meta.url))

try {
  await page.goto(baseURL, {waitUntil: 'networkidle'})
  await page.getByRole('heading', {name: /The Last Ticket/}).waitFor()
  await page.locator('.receipt').first().waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})

  assert.ok(await page.locator('.incident-view.theater').isVisible())
  assert.equal(await page.locator('#inspector-slot').isVisible(), false)
  const theaterLayout = await page.evaluate(() => {
    const rect = selector => {
      const bounds = document.querySelector(selector).getBoundingClientRect()
      return {top: bounds.top, bottom: bounds.bottom}
    }
    return {scene: rect('#scene-panel'), timeline: rect('.timeline'), action: rect('.primary-action')}
  })
  assert.ok(theaterLayout.scene.top < 300, `theater scene starts at ${theaterLayout.scene.top}`)
  assert.ok(theaterLayout.timeline.top < 768, 'timeline controls are below the initial viewport')
  assert.ok(theaterLayout.action.bottom < 768, 'primary action is below the initial viewport')
  const theaterClock = await page.locator('.time-readout span').innerText()
  const incidentText = await page.locator('.incident-view').innerText()
  assert.doesNotMatch(incidentText, /\b1 orders\b|\b1 retries\b/)
  assert.equal(await page.locator('details.advanced-panel').evaluate(element => element.open), false)
  assert.match(await page.locator('#policy-select').innerText(), /Stable Idempotency/)
  await shot('01-theater-desktop.png')
  await fullShot('01-theater-desktop-full.png')

  await page.getByRole('button', {name: 'LAB'}).click()
  await page.locator('.incident-view.laboratory').waitFor()
  assert.equal(await page.locator('.time-readout span').innerText(), theaterClock)
  await page.locator('.receipt.duplicate').last().click()
  await page.locator('.inspector .event-heading').waitFor()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('02-laboratory-desktop.png')
  await fullShot('02-laboratory-desktop-full.png')

  await page.locator('#policy-select').selectOption('stable')
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 1)
  await page.locator('#policy-select').selectOption('fresh')
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  await page.getByRole('button', {name: 'Restart'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 0)
  await page.getByRole('button', {name: 'Final event'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)

  await page.locator('.boundary-set button', {hasText: '1000'}).click()
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 1)
  await page.locator('.boundary-set button', {hasText: '1001'}).click()
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  await page.locator('.hero-copy h1').click()
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 0)
  await page.keyboard.press('End')
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)

  await page.getByRole('button', {name: '02 Futures'}).click()
  await page.getByText('Four ways to answer a timeout.').waitFor()
  assert.doesNotMatch(await page.locator('.futures-view').innerText(), /completion: -1/)

  await page.getByRole('button', {name: '03 Challenges'}).click()
  await page.getByRole('button', {name: /CHALLENGE THE WINNER/}).click()
  await page.locator('.challenge-matrix').waitFor({timeout: 20_000})
  const firstChallengeRow = await page.locator('.challenge-row').first().innerText()
  assert.match(firstChallengeRow, /Not evaluated — primary execution failed\./)
  assert.doesNotMatch(firstChallengeRow, /0 \/ 0|No failed challenge invariant/)

  const frontierStart = performance.now()
  await page.getByRole('button', {name: '04 Frontier'}).click()
  await page.locator('.frontier-chart').waitFor({timeout: 30_000})
  const frontierZeroMs = performance.now() - frontierStart
  assert.match(await page.locator('.frontier-source').innerText(), /FULL CONVENTIONAL BENCHMARK/)
  assert.equal(await page.locator('.frontier-table tbody tr').count(), 12)
  assert.ok(await page.locator('.frontier-point').count() >= 1)
  await page.locator('.frontier-point').first().focus()
  await page.keyboard.press('Enter')
  await page.locator('.frontier-candidate-title').waitFor()
  await page.waitForTimeout(450)
  await shot('03-frontier-zero-latency.png')
  await fullShot('03-frontier-zero-latency-full.png')

  await page.getByRole('button', {name: '700 ms', exact: true}).click()
  await page.locator('.frontier-chart').waitFor({timeout: 30_000})
  await page.waitForFunction(() => document.querySelector('.frontier-source small')?.textContent.includes('700 ms'))
  await page.locator('.frontier-change').waitFor()
  await page.waitForTimeout(450)
  await shot('04-frontier-700-latency.png')
  await fullShot('04-frontier-700-latency-full.png')

  await page.getByRole('button', {name: 'Customer experience'}).click()
  await page.waitForTimeout(450)
  await shot('05-frontier-customer-experience.png')
  await page.getByRole('button', {name: 'Operational efficiency'}).click()
  await page.waitForTimeout(450)
  await shot('06-frontier-operational-efficiency.png')

  await page.getByRole('button', {name: 'Latency budget'}).click()
  await page.locator('#frontier-budget').fill('1600')
  await page.locator('#frontier-budget').press('Tab')
  await page.waitForTimeout(450)
  assert.match(await page.locator('.decision-outcome').innerText(), /RECOMMENDED|LATENCY BUDGET UNMET/)
  await shot('07-frontier-latency-budget.png')

  await page.getByRole('button', {name: '05 Evidence'}).click()
  await page.getByText('Receipts for the receipts.').waitFor()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {origin: new URL(baseURL).origin})
  const firstDownloadPromise = page.waitForEvent('download')
  await page.getByRole('button', {name: /DOWNLOAD EVIDENCE/}).click()
  const firstDownload = await firstDownloadPromise
  const firstPath = fileURLToPath(new URL('reproduction-zero.json', output))
  await firstDownload.saveAs(firstPath)
  const firstCommand = `node lab/replay.mjs "./${firstDownload.suggestedFilename()}"`
  assert.equal(await page.locator('.command-block').first().innerText(), firstCommand)
  await page.getByRole('button', {name: 'COPY REPRODUCTION'}).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), firstCommand)

  await page.getByRole('button', {name: '01 Incident'}).click()
  await page.locator('#lookupMs').fill('700')
  await page.locator('.primary-action[data-action="run-incident"]').click()
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 15_000})
  await page.getByRole('button', {name: '05 Evidence'}).click()
  const secondDownloadPromise = page.waitForEvent('download')
  await page.getByRole('button', {name: /DOWNLOAD EVIDENCE/}).click()
  const secondDownload = await secondDownloadPromise
  const secondPath = fileURLToPath(new URL('reproduction-700.json', output))
  await secondDownload.saveAs(secondPath)
  assert.notEqual(firstDownload.suggestedFilename(), secondDownload.suggestedFilename())
  const secondCommand = `node lab/replay.mjs "./${secondDownload.suggestedFilename()}"`
  assert.equal(await page.locator('.command-block').first().innerText(), secondCommand)
  for (const evidencePath of [firstPath, secondPath]) {
    const replay = spawnSync(process.execPath, [replayScript, evidencePath], {encoding: 'utf8'})
    assert.equal(replay.status, 0, replay.stderr || replay.stdout)
    assert.match(replay.stdout, /Reproduced /)
  }
  await page.waitForTimeout(350)
  await shot('10-evidence-reproduction.png')

  await page.setViewportSize({width: 390, height: 844})
  await page.getByRole('button', {name: '01 Incident'}).click()
  await page.getByRole('button', {name: 'THEATER'}).click()
  await page.locator('.incident-view.theater').waitFor()
  const mobileLayout = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    return {action: rect('.primary-action').bottom, scene: rect('#scene-panel').top, timeline: rect('.timeline').top}
  })
  assert.ok(mobileLayout.action < 844 && mobileLayout.scene < 844, 'mobile primary experience is below first screen')
  await page.waitForTimeout(450)
  await shot('08-theater-mobile.png')
  await fullShot('08-theater-mobile-full.png')

  await page.getByRole('button', {name: '04 Frontier'}).click()
  await page.locator('.frontier-chart').waitFor({timeout: 30_000})
  const overflowFrontier = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflowFrontier <= 1)
  await page.waitForTimeout(450)
  await shot('09-frontier-mobile.png')
  await fullShot('09-frontier-mobile-full.png')

  await page.getByRole('button', {name: '01 Incident'}).click()
  await page.getByRole('button', {name: 'LAB'}).click()
  await page.locator('.incident-view.laboratory').waitFor()
  const mobileLabSceneHeight = await page.locator('#scene-panel').evaluate(element => element.getBoundingClientRect().height)
  assert.ok(mobileLabSceneHeight > 150, `mobile laboratory scene height is ${mobileLabSceneHeight}`)

  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720],
    [768, 1024], [390, 844], [360, 800]]) {
    await page.setViewportSize({width, height})
    await page.getByRole('button', {name: '01 Incident'}).click()
    await page.locator('.incident-view').waitFor()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, `${width}×${height} overflows horizontally by ${overflow}px`)
  }

  assert.deepEqual(errors, [])
  console.log('Browser automation passed: theater, laboratory, frontier, evidence replay, mobile')
  console.log(`Frontier zero-latency benchmark through chart render: ${frontierZeroMs.toFixed(1)} ms wall-clock`)
  console.log('Two same-seed evidence downloads produced distinct filenames and replayed successfully')
  console.log(`Screenshots: ${output.pathname}`)
} finally {
  await browser.close()
}
