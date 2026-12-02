import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('../frontend/node_modules/playwright')
const b = await chromium.launch()
const page = await b.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
await page.locator('.online-input').first().fill('调试' + (Date.now() % 1000))
await page.locator('.btn-gold').first().click()
await page.waitForURL('**/lobby', { timeout: 8000 })
await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
await page.waitForURL('**/practice', { timeout: 8000 })
await page.locator('.count-chip', { hasText: '2' }).first().click()
await page.locator('.btn-start').click()
await page.locator('.hand-panel.is-selectable').first().waitFor({ timeout: 45000 })
const probe = await page.evaluate(() => {
  const panel = document.querySelector('.hand-panel')
  const header = panel?.querySelector('.hand-header')
  const badge = panel?.querySelector('.points-badge .points-num')
  return {
    panelClass: panel?.className,
    headerColor: header ? getComputedStyle(header).color : null,
    numColor: badge ? getComputedStyle(badge).color : null,
    textVar: panel ? getComputedStyle(panel).getPropertyValue('--text') : null,
  }
})
console.log('STYLE PROBE:', JSON.stringify(probe))
await page.locator('.hand-panel.is-selectable').first().waitFor({ timeout: 45000 })
const probe2 = await page.evaluate(() => {
  const hits = []
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch { continue }
    for (const r of rules) {
      const t = r.cssText || ''
      if (t.includes('--text')) hits.push(t.slice(0, 150))
    }
  }
  const panel = document.querySelector('.hand-panel')
  if (panel) panel.classList.add('pressure-2')
  const header = panel?.querySelector('.hand-header')
  return {
    styleSheetCount: document.styleSheets.length,
    textRules: hits,
    textVar: panel ? getComputedStyle(panel).getPropertyValue('--text') : null,
    headerColor: header ? getComputedStyle(header).color : null,
  }
})
console.log('STYLE PROBE 4x:', JSON.stringify(probe2, null, 1))
const sel = page.locator('.hand-panel.is-selectable').first()
await sel.click()
console.log('panel classes:', await sel.getAttribute('class'))
const hitBtn = page.locator('.btn-hit')
for (let i = 0; i < 3; i++) {
  try {
    await hitBtn.click({ timeout: 9000 })
    console.log('click', i, 'ok')
  } catch (e) {
    console.log('click', i, 'FAIL:', String(e).split('\n')[0], '| disabled=', await hitBtn.isDisabled().catch(() => '?'))
    break
  }
  await new Promise((r) => setTimeout(r, 2300))
}
await new Promise((r) => setTimeout(r, 2000))
console.log('badges:', await page.locator('.hand-panel .multiplier-badge').allTextContents())
console.log('selected classes:', await page.locator('.hand-panel.is-selected').getAttribute('class'))
console.log('ribbons:', await page.locator('.status-ribbon').allTextContents())
console.log('points:', await page.locator('.points-num').allTextContents())
await page.screenshot({ path: 'shots/debug-tier45.png' })
await b.close()
