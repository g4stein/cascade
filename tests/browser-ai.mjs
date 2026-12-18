import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

export async function testAIRepair(browser, baseURL, output) {
  const dir = new URL('phase-5a/', output)
  await mkdir(dir, {recursive: true})
  const context = await browser.newContext({viewport: {width: 1672, height: 940}, acceptDownloads: true, reducedMotion: 'reduce'})
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const attemptedExternal = []
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue()
      attemptedExternal.push(route.request().url())
      return route.abort()
    })
    const ar = page.locator('cascade-ai-repair')
    const chapter = index => ar.locator(`.ar-chapters [data-chapter="${index}"]`).click()
    const shot = async (name, fullPage = false) => {
      await page.evaluate(() => scrollTo(0, 0))
      await page.screenshot({path: fileURLToPath(new URL(`${name}.png`, dir)), fullPage})
    }
    const elementShot = async (selector, name) => {
      await ar.locator(selector).screenshot({path: fileURLToPath(new URL(`${name}.png`, dir))})
    }
    const noOverflow = async label => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label} overflows horizontally`)
    }
    await page.addInitScript(() => localStorage.setItem('cascade-renderer', 'svg'))
    await page.goto(baseURL)
    await page.getByRole('button', {name: /PLAY INCIDENT/}).waitFor()
    assert.equal(await page.getByRole('link', {name: /Follow the AI repair/}).count(), 0)
    await page.locator('#timeline-range').focus()
    await page.locator('#timeline-range').press('End')
    await page.getByRole('link', {name: /Follow the AI repair/}).click()
    await ar.getByRole('heading', {name: 'One ticket. Two charges.'}).waitFor()

    // Incident: two substantial physical receipts, linked to an interactive causal trace.
    const receipts = ar.locator('.ar-paper-receipt')
    assert.equal(await receipts.count(), 2)
    assert.match(await receipts.nth(0).innerText(), /\$25\.00 USD.*C1.*100 ms.*O42.*B12.*E4/is)
    assert.match(await receipts.nth(1).innerText(), /Additional charge.*\$25\.00 USD.*C2.*1,100 ms.*O42.*B12.*E10/is)
    assert.match(await ar.locator('.ar-finding').innerText(), /DuplicateCharges.*E4.*E10/)
    assert.equal(await ar.locator('.ar-causal-bridge button').count(), 5)
    assert.equal(await ar.locator('.ar-paper-receipt.duplicate.active').count(), 1)
    assert.equal(await ar.locator('[data-trace-row="E10"] button').getAttribute('aria-pressed'), 'true')
    await ar.locator('.ar-paper-receipt [data-incident-event="E4"]').click()
    assert.equal(await ar.locator('[data-trace-row="E4"] button').getAttribute('aria-pressed'), 'true')
    assert.equal(await receipts.nth(0).evaluate(element => element.classList.contains('active')), true)
    assert.match(await ar.locator('[data-incident-detail]').innerText(), /E4.*Charge committed.*C1.*100 ms/s)
    await ar.locator('[data-trace-row="E6"] button').click()
    assert.match(await ar.locator('[data-incident-detail]').innerText(), /E6.*Client timeout.*1,000 ms/s)
    await shot('01-desktop-incident', true)

    await chapter(1)
    await ar.getByText('Inspect the primary replay').click()
    assert.match(await ar.locator('.ar-behavior').innerText(), /order\/lookup\/2/)
    assert.match(await ar.locator('.ar-policy-result').innerText(), /Deadline satisfied.*1,001 ms.*1/s)
    await shot('02-first-repair')

    // Counterexample: no outcome before the relevant ticket is visible.
    await chapter(2)
    assert.doesNotMatch(await ar.locator('.ar-boundary').innerText(), /2,501|1,501/)
    assert.equal(await ar.locator('.ar-mag-ticket').isVisible(), false)
    assert.match(await ar.locator('[data-result-lane="0"]').innerText(), /Pending.*Ticket not yet visible/s)
    assert.match(await ar.locator('[data-mag-caption]').innerText(), /No original ticket is visible yet/)
    await shot('03-counterexample-before', true)
    await ar.getByRole('button', {name: 'Next event'}).press('Enter')
    assert.match(await ar.locator('.ar-lane').first().innerText(), /E0 · Run started/)
    assert.match(await ar.locator('.ar-lane').last().innerText(), /Waiting to start/)
    await ar.getByRole('button', {name: 'Show result'}).click()
    const timingText = await ar.locator('.ar-timing').innerText()
    assert.match(timingText, /Waiting\s2,000\sms \+ lookup recovery\s501\sms = 2,501\sms to ticket/)
    assert.match(timingText, /Waiting\s1,000\sms \+ lookup recovery\s501\sms = 1,501\sms to ticket/)
    assert.match(await ar.locator('.ar-boundary').innerText(),
      /Original repair: 2,501 ms, 1 ms late, Deadline violated\. Revised repair: 1,501 ms, 999 ms remaining, Deadline satisfied\./)
    assert.match(await ar.locator('[data-result-lane="0"]').innerText(), /2,501 ms.*1 ms late · Deadline violated/s)
    assert.match(await ar.locator('[data-result-lane="1"]').innerText(), /1,501 ms.*999 ms remaining · Deadline satisfied/s)
    assert.match(await ar.locator('[data-scale-label]').innerText(), /4 ms across this strip; overview: 3,000 ms across/)
    assert.equal(await ar.locator('.ar-mag-ticket').isVisible(), true)
    assert.equal(await ar.locator('.ar-mag-ticket').evaluate(element => element.style.left), '75%')
    assert.equal(await ar.locator('.ar-mag-late').getAttribute('data-label'), '1 ms late')
    await shot('04-counterexample-after', true)
    await elementShot('.ar-boundary-stage', '05-magnified-boundary')

    await page.getByRole('button', {name: 'Switch to dark theme'}).click()
    assert.match(await ar.locator('.ar-boundary').innerText(), /1 ms late/)
    await shot('11-dark-mode', true)
    await page.getByRole('button', {name: 'Switch to light theme'}).click()

    await chapter(3)
    await ar.getByText('Same behavior as Reconciliation.', {exact: true}).waitFor()
    const revisionText = await ar.locator('.ar-revision-ledger').innerText()
    assert.match(revisionText, /2,501 ms, 1 ms late, Deadline violated/)
    assert.match(revisionText, /1,501 ms, 999 ms remaining, Deadline satisfied/)
    await shot('06-revision')

    // Unseen trial.
    await chapter(4)
    await ar.getByRole('heading', {name: 'Case matrix'}).waitFor({timeout: 30_000})
    assert.equal(await ar.locator('.ar-matrix button').count(), 100)
    assert.match(await ar.locator('.ar-score').innerText(), /56.*92.*100/s)
    const findingsText = await ar.locator('.ar-findings-grid').innerText()
    assert.match(findingsText, /Cases fixed\s+36/s)
    assert.match(findingsText, /Newly broken\s+0/s)
    assert.match(findingsText, /Remaining failures\s+8/s)
    assert.match(findingsText, /Additional provider ops\s+\+20/s)
    assert.match(findingsText, /Virtual p95\s+2,820 ms/s)
    assert.match(findingsText, /down from 4,000 ms/)
    assert.match(findingsText, /Failed under every behavior\s+3/s)
    assert.match(await ar.locator('.ar-qualification').innerText(), /Strict qualification not met/)
    assert.match(await ar.locator('.ar-tradeoff').innerText(), /20 additional provider operations.*36 fixed cases.*8 deadline failures remain/s)
    assert.equal(await ar.locator('[data-case="19"]').getAttribute('data-every'), 'true')
    assert.match(await ar.locator('[data-case="19"]').getAttribute('aria-label'), /every legal behavior failed/)
    await shot('07-unseen-trial')
    await page.getByRole('button', {name: 'Switch to dark theme'}).click()
    await noOverflow('dark unseen trial')
    await shot('11b-dark-trial')
    await page.getByRole('button', {name: 'Switch to light theme'}).click()
    await ar.locator('[data-reveal-changes]').click()
    assert.equal(await ar.locator('[data-reveal-changes]').getAttribute('aria-pressed'), 'true')
    assert.equal(await ar.locator('.ar-matrix').evaluate(element => element.classList.contains('is-revealing')), true)
    assert.match(await ar.locator('[data-reveal-status]').innerText(), /36 fixed cases highlighted; 0 newly broken/)
    await shot('07b-changes-revealed', true)
    await ar.locator('[data-reveal-changes]').click()
    assert.equal(await ar.locator('.ar-matrix').evaluate(element => element.classList.contains('is-revealing')), false)
    await ar.locator('[data-case="0"]').focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await ar.locator('[data-case="1"]').evaluate(element => element === document.activeElement), true)
    await page.keyboard.press('ArrowDown')
    assert.equal(await ar.locator('[data-case="11"]').evaluate(element => element === document.activeElement), true)
    await page.keyboard.press('Enter')
    await ar.getByRole('heading', {name: 'unseen/12'}).waitFor()
    assert.equal(await ar.locator('[data-case="11"]').getAttribute('aria-pressed'), 'true')

    // Evidence-driven shortcuts and case inspector.
    await ar.locator('[data-shortcut="repaired"]').click()
    await ar.getByRole('heading', {name: 'unseen/1'}).waitFor()
    assert.match(await ar.locator('.ar-case-inspector').innerText(), /Fixed/i)
    assert.match(await ar.locator('.ar-case-verdict').innerText(), /Deadline satisfied/)
    assert.equal(await ar.locator('[data-case="0"]').getAttribute('aria-pressed'), 'true')
    await shot('08-repaired-case', true)

    await ar.locator('[data-shortcut="remainingFailure"]').click()
    await ar.getByRole('heading', {name: 'unseen/14'}).waitFor()
    assert.match(await ar.locator('.ar-case-inspector').innerText(), /Failed both/i)
    assert.match(await ar.locator('.ar-case-verdict').innerText(), /Deadline violated.*ms late/s)
    await shot('09-remaining-failure', true)

    await ar.locator('[data-shortcut="everyFailure"]').click()
    await ar.getByRole('heading', {name: 'unseen/20'}).waitFor()
    const caseText = await ar.locator('.ar-case-inspector').innerText()
    assert.match(caseText, /Every legal behavior failed/i)
    assert.match(await ar.locator('.ar-case-verdict').innerText(), /Deadline violated.*320 ms late/s)
    const measures = await ar.locator('.ar-case-measures').innerText()
    assert.match(measures, /Arrival\s+108 ms/s)
    assert.match(measures, /Ticket issued\s+2,928 ms/s)
    assert.match(measures, /Deadline instant\s+2,608 ms/s)
    assert.match(measures, /Deadline budget\s+2,500 ms/s)
    assert.match(measures, /Elapsed latency\s+2,820 ms/s)
    assert.match(measures, /Provider operations\s+3/s)
    assert.match(measures, /2,928 ms − 108 ms = 2,820 ms elapsed latency/)
    assert.match(measures, /expires at 2,608 ms absolute/)
    assert.match(measures, /2,820 ms − 2,500 ms = 320 ms past the deadline/)
    const faultText = await ar.locator('.ar-case-faults').innerText()
    assert.match(faultText, /Worker restart at 1,284 ms/)
    assert.match(faultText, /Worker restarted at 1,284 ms \(E8\)/)
    assert.match(faultText, /Ledger lookup lost at 1,752 ms \(E9\)/)
    assert.match(faultText, /Provider response lost at 2,738 ms \(E12\)/)
    assert.match(await ar.locator('[data-event-row="E14"]').innerText(), /cited by Deadline/)
    assert.equal(await ar.locator('[data-event-row="E14"]').evaluate(element => element.classList.contains('is-cited')), true)
    await ar.locator('.ar-case-events [data-cite-event="E14"]').click()
    assert.equal(await ar.locator('[data-event-row="14"]').count(), 0)
    assert.equal(await ar.locator('[data-event-row="E14"]').evaluate(element => element.classList.contains('is-active')), true)
    await ar.locator('[data-case-run="before"]').click()
    assert.match(await ar.locator('.ar-run-summary').innerText(), /Original · fail.*3,820 ms to ticket.*2 ops/s)
    const originalFault = await ar.locator('.ar-case-faults').innerText()
    assert.notEqual(originalFault, faultText)
    assert.match(originalFault, /Provider response lost at 2,738 ms/)
    await ar.locator('[data-case-run="after"]').click()
    await ar.locator('.ar-tech-evidence summary').click()
    assert.match(await ar.locator('.ar-tech-evidence').innerText(), /Revised trace SHA-256/i)
    assert.match(await ar.locator('.ar-tech-evidence').innerText(), /Revised scheduler SHA-256/i)
    await shot('10-all-fail-case', true)

    await ar.getByText('Compare all 12 legal behaviors', {exact: true}).click()
    assert.equal(await ar.locator('tbody tr').count(), 12)
    assert.match(await ar.locator('tbody').innerText(), /Reconciliation · Revised AI/)
    await ar.getByLabel('Workload').selectOption('historical-benchmark-700')
    await ar.locator('tbody tr').first().waitFor()
    await ar.getByRole('button', {name: 'Verify experiment'}).click()
    await ar.getByText(/Verified locally · 8 suites matched/).waitFor({timeout: 60_000})
    const downloadPromise = page.waitForEvent('download')
    await ar.getByRole('button', {name: 'Export evidence'}).click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), 'cascade-repair-demo.json')
    await download.saveAs(fileURLToPath(new URL('cascade-repair-demo.json', dir)))

    // Responsive coverage and typography.
    const viewports = [[1672, 940], [1366, 768], [1280, 720], [430, 932], [390, 844], [360, 800], [320, 800]]
    for (const [width, height] of viewports) {
      await page.setViewportSize({width, height})
      for (const index of [0, 1, 2, 3, 4]) {
        await chapter(index)
        if (index === 2) await ar.getByRole('button', {name: 'Show result'}).click()
        if (index === 4) await ar.locator('.ar-matrix').waitFor()
        await noOverflow(`${width}x${height} chapter ${index}`)
        if (index === 4) {
          if (width <= 430) {
            await ar.locator('[data-view-mode="list"]').click()
            const minHeight = await ar.locator('.ar-matrix button').first().evaluate(element => element.getBoundingClientRect().height)
            assert.ok(minHeight >= 44, `${width}px list targets are ${minHeight}px`)
            await noOverflow(`${width}x${height} list mode`)
          }
          if (width === 360) {
            await ar.locator('[data-view-mode="grid"]').click()
            const cell = await ar.locator('[data-case="0"]').evaluate(element => element.getBoundingClientRect())
            assert.ok(cell.width >= 24 && cell.height >= 30, `matrix cell too small at 360px: ${cell.width}x${cell.height}`)
            await noOverflow('360px matrix mode')
            await ar.locator('[data-view-mode="list"]').click()
          }
        }
      }
      if (width === 390) {
        await chapter(4)
        await ar.locator('[data-view-mode="list"]').click()
        await ar.locator('.ar-matrix').waitFor()
        await shot('12-mobile-trial', true)
      }
      if (width === 1366) await shot('19-desktop-1366-trial')
      if (width === 1280) {
        await chapter(2)
        await ar.getByRole('button', {name: 'Show result'}).click()
        await shot('20-desktop-1280-counterexample')
      }
      if (width === 320) await shot('21-mobile-320-trial')
    }

    await page.setViewportSize({width: 1366, height: 768})
    await chapter(0)
    const typeAudit = await ar.evaluate(root => {
      const size = selector => parseFloat(getComputedStyle(root.querySelector(selector)).fontSize)
      return {
        body: parseFloat(getComputedStyle(root).fontSize),
        lead: size('.ar-heading > p:last-child'),
        kicker: size('.ar-kicker'),
        note: size('.ar-panel-meta'),
        trace: size('.ar-incident-trace time'),
        receipt: size('.ar-receipt-facts dd')
      }
    })
    assert.ok(typeAudit.body >= 15 && typeAudit.lead >= 15, `body/lead type too small: ${JSON.stringify(typeAudit)}`)
    assert.ok(typeAudit.kicker >= 12 && typeAudit.note >= 12 && typeAudit.trace >= 12, `metadata type too small: ${JSON.stringify(typeAudit)}`)
    assert.ok(typeAudit.receipt >= 13, `receipt type too small: ${JSON.stringify(typeAudit)}`)

    // Mobile counterexample and selected-case return flow.
    await page.setViewportSize({width: 360, height: 800})
    await chapter(2)
    await ar.getByRole('button', {name: 'Show result'}).click()
    assert.match(await ar.locator('.ar-boundary').innerText(), /1 ms late/)
    assert.equal(await ar.locator('.ar-mag-ticket').isVisible(), true)
    await noOverflow('360px counterexample')
    await shot('13-mobile-counterexample', true)

    await page.setViewportSize({width: 390, height: 844})
    await chapter(4)
    await ar.locator('.ar-matrix').waitFor()
    await ar.locator('[data-view-mode="list"]').click()
    await ar.locator('[data-shortcut="everyFailure"]').click()
    await ar.getByRole('heading', {name: 'unseen/20'}).waitFor()
    assert.equal(await ar.locator('.ar-trial-layout').getAttribute('data-mobile-detail'), 'true')
    assert.equal(await ar.locator('.ar-matrix-panel').isVisible(), false)
    assert.match(await ar.locator('.ar-back-cases').innerText(), /Back to case list/)
    await noOverflow('390px selected case')
    await shot('14-mobile-selected-case', true)
    await ar.locator('[data-back-to-cases]').click()
    assert.equal(await ar.locator('.ar-trial-layout').getAttribute('data-mobile-detail'), 'false')
    assert.equal(await ar.locator('.ar-matrix-panel').isVisible(), true)
    await page.waitForFunction(() => document.activeElement?.dataset.case === '19')
    await ar.locator('[data-view-mode="grid"]').click()
    await ar.locator('[data-case="19"]').focus()
    await ar.locator('[data-case="19"]').click()
    await ar.getByRole('heading', {name: 'unseen/20'}).waitFor()
    assert.match(await ar.locator('.ar-back-cases').innerText(), /Back to case matrix/)
    await ar.locator('[data-back-to-cases]').click()
    await page.waitForFunction(() => document.activeElement?.dataset.case === '19')

    // 200% zoom check on the densest chapter.
    await page.setViewportSize({width: 1366, height: 768})
    await chapter(4)
    await ar.locator('.ar-matrix').waitFor()
    await page.evaluate(() => { document.body.style.zoom = '2' })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'AI Repair overflows at 200% zoom')
    await page.evaluate(() => { document.body.style.zoom = '' })

    await page.getByRole('button', {name: 'Challenges', exact: true}).click()
    await ar.waitFor({state: 'detached'})
    assert.deepEqual(errors, [])
    assert.deepEqual(attemptedExternal, [])
    console.log('AI Repair browser checks passed: receipts, boundary, shortcuts, inspector, dark mode, responsive list/detail and 200% zoom')
  } finally { await context.close() }

  const touch = await browser.newContext({viewport: {width: 360, height: 800}, isMobile: true, hasTouch: true})
  try {
    const page = await touch.newPage()
    await page.goto(`${baseURL}#repair/ai`)
    await page.locator('.ar-chapters [data-chapter="4"]').tap()
    await page.getByRole('heading', {name: 'Case matrix'}).waitFor({timeout: 30_000})
    assert.equal(await page.locator('.ar-matrix').getAttribute('data-view'), 'list')
    await page.getByRole('button', {name: /Failed both 8/}).tap()
    await page.locator('.ar-matrix button:enabled').first().tap()
    await page.locator('.ar-case-inspector').waitFor()
    assert.equal(await page.locator('.ar-trial-layout').getAttribute('data-mobile-detail'), 'true')
    assert.match(await page.locator('.ar-case-top h3').innerText(), /unseen\/14/)
    await page.locator('[data-back-to-cases]').tap()
    await page.waitForFunction(() => document.activeElement?.dataset.case === '13')
  } finally { await touch.close() }

  const guided = await browser.newContext({viewport: {width: 1366, height: 768}})
  try {
    const page = await guided.newPage()
    await page.goto(`${baseURL}#repair/ai`)
    await page.locator('.ar-chapters [data-chapter="2"]').click()
    await page.getByRole('button', {name: 'Play comparison'}).click()
    await page.waitForFunction(() => document.querySelector('.ar-transport output')?.textContent === '2,500 ms', {timeout: 15_000})
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.ar-transport output').innerText(), '2,500 ms')
    assert.match(await page.locator('[data-mag-caption]').innerText(), /No original ticket is visible yet/)
    await page.getByText(/Original repair: 2,501 ms, 1 ms late, Deadline violated/).waitFor({timeout: 10_000})
    assert.match(await page.locator('.ar-boundary').innerText(), /Revised repair: 1,501 ms, 999 ms remaining, Deadline satisfied/)
  } finally { await guided.close() }
}
