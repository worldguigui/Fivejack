import { chromium } from 'playwright'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
await page.getByRole('button', { name: '3', exact: true }).click()
await page.getByRole('button', { name: /入\s*局/ }).click()
await page.waitForTimeout(6000)

for (let i = 0; i < 10; i++) {
  const btn = page.getByRole('button', { name: /停\s*牌/ })
  if (!(await btn.isEnabled().catch(() => false))) break
  await btn.click()
  await page.waitForTimeout(500)
}

for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(500)
  const badge = await page.evaluate(() => document.querySelector('.phase-badge')?.textContent)
  if (badge === '结算') break
}
await page.waitForTimeout(2500)

const dump = await page.evaluate(() => {
  const s = window.__fd.getState()
  return {
    viewPhase: s.view?.phase,
    viewDealer: s.view?.dealer,
    busy: s.busy,
    displayDealer: s.display?.dealer,
    displayHandsPts: s.display?.hands.map((h) => `${h.id}:${h.points}/${h.status}`),
    viewHandsPts: s.view?.player.hands.map((h) => `${h.id}:${h.visiblePoints}/${h.status}`),
  }
})
console.log(JSON.stringify(dump, null, 2))
await browser.close()
