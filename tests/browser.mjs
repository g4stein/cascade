import {chromium} from 'playwright'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const baseURL = process.env.CASCADE_URL ?? 'http://127.0.0.1:4173/'
const output = new URL('../test-results/', import.meta.url)
await mkdir(output, {recursive: true})
const browser = await chromium.launch({headless: true})
const page = await browser.newPage({viewport: {width: 1440, height: 900}})
const errors = []
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text())
})
page.on('pageerror', error => errors.push(error.message))

try {
  await page.goto(baseURL, {waitUntil: 'networkidle'})
  await page.getByRole('heading', {name: /The Last Ticket/}).waitFor()
  await page.locator('.receipt').first().waitFor({timeout: 15_000})
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 2)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 10_000})
  await page.locator('.receipt.duplicate').last().click()
  await page.locator('.inspector .event-heading').waitFor()
  await page.waitForTimeout(450)
  await page.evaluate(() => window.scrollTo(0, 0))
  const incidentText = await page.locator('.incident-view').innerText()
  assert.doesNotMatch(incidentText, /\b1 orders\b|\b1 retries\b/)
  await page.screenshot({path: fileURLToPath(new URL('01-incident.png', output)), fullPage: true})
  await page.locator('.scene-panel').screenshot({path: fileURLToPath(new URL('02-duplicate-charge.png', output))})

  await page.getByRole('button', {name: 'Stable Idempotency'}).click()
  await page.waitForFunction(() => document.querySelectorAll('.receipt').length === 1)
  await page.getByRole('button', {name: 'Fresh Key'}).click()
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
  await page.keyboard.press('Space')
  await page.getByRole('button', {name: 'Pause'}).waitFor()
  await page.keyboard.press('Space')
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor()

  await page.getByRole('button', {name: '02 Futures'}).click()
  await page.getByText('Four ways to answer a timeout.').waitFor()
  await page.getByRole('button', {name: 'Final event'}).click()
  await page.waitForTimeout(450)
  const futuresText = await page.locator('.futures-view').innerText()
  assert.doesNotMatch(futuresText, /completion: -1/)
  assert.match(futuresText, /completion 100%/)
  await page.screenshot({path: fileURLToPath(new URL('03-futures.png', output)), fullPage: true})

  await page.getByRole('button', {name: '03 Challenges'}).click()
  await page.getByRole('button', {name: /CHALLENGE THE WINNER/}).click()
  await page.locator('.challenge-matrix').waitFor({timeout: 20_000})
  await page.waitForTimeout(650)
  const firstChallengeRow = await page.locator('.challenge-row').first().innerText()
  assert.match(firstChallengeRow, /Not evaluated — primary execution failed\./)
  assert.doesNotMatch(firstChallengeRow, /0 \/ 0|No failed challenge invariant/)
  await page.screenshot({path: fileURLToPath(new URL('04-challenge.png', output)), fullPage: true})

  await page.getByRole('button', {name: '04 Evidence'}).click()
  await page.getByText('Receipts for the receipts.').waitFor()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {origin: new URL(baseURL).origin})
  const download = page.waitForEvent('download')
  await page.getByRole('button', {name: /DOWNLOAD EVIDENCE/}).click()
  const artifact = await download
  assert.ok(artifact.suggestedFilename().endsWith('.json'))
  const expectedCommand = `node lab/replay.mjs "./${artifact.suggestedFilename()}"`
  assert.equal(await page.locator('.command-block').first().innerText(), expectedCommand)
  await page.getByRole('button', {name: 'COPY REPRODUCTION'}).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expectedCommand)
  const evidencePath = fileURLToPath(new URL('imported-evidence.json', output))
  await artifact.saveAs(evidencePath)
  await page.locator('#evidence-file').setInputFiles({
    name: 'invalid-evidence.json', mimeType: 'application/json',
    buffer: Buffer.from('{"schemaVersion":2,"engineVersion":"2.0.0"}')
  })
  await page.locator('.import-status.error').waitFor()
  await page.locator('#evidence-file').setInputFiles(evidencePath)
  await page.locator('.import-status.success').waitFor({timeout: 20_000})
  await page.waitForTimeout(450)
  await page.screenshot({path: fileURLToPath(new URL('05-evidence.png', output)), fullPage: true})

  await page.setViewportSize({width: 390, height: 844})
  await page.getByRole('button', {name: '04 Evidence'}).click()
  await page.waitForTimeout(300)
  assert.equal(await page.evaluate(() => {
    const command = document.querySelector('.command-block')
    return command.scrollWidth > command.clientWidth + 1
  }), false)
  await page.getByRole('button', {name: '01 Incident'}).click()
  await page.locator('.incident-view').waitFor()
  await page.waitForTimeout(450)
  await page.screenshot({path: fileURLToPath(new URL('06-mobile.png', output)), fullPage: true})

  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720],
    [768, 1024], [390, 844], [360, 800]]) {
    await page.setViewportSize({width, height})
    await page.getByRole('button', {name: '01 Incident'}).click()
    await page.locator('.incident-view').waitFor()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(overflow <= 1, `${width}×${height} overflows horizontally by ${overflow}px`)
  }

  await page.setViewportSize({width: 1440, height: 900})
  await page.getByRole('button', {name: '01 Incident'}).click()
  await page.locator('#scenario-select').selectOption('flash-sale')
  const started = performance.now()
  await page.locator('.primary-action[data-action="run-incident"]').click()
  await page.locator('.aggregate-svg').waitFor({timeout: 20_000})
  const flashExecutionMs = performance.now() - started
  assert.equal(await page.locator('.mini-seat').count(), 100)
  await page.getByRole('button', {name: 'Play', exact: true}).waitFor({timeout: 20_000})
  assert.match(await page.locator('.incident-metrics > div').nth(2).innerText(), /100/)

  assert.deepEqual(errors, [])
  console.log('Browser automation passed: incident, futures, challenge, evidence, download, mobile')
  console.log(`Flash-sale comparison to aggregate render: ${flashExecutionMs.toFixed(1)} ms wall-clock`)
  console.log(`Screenshots: ${output.pathname}`)
} finally {
  await browser.close()
}
