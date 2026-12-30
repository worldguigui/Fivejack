import { chromium } from 'playwright'
import fs from 'node:fs'

const OUT = '../shots'
fs.mkdirSync(OUT, { recursive: true })
const shot = async (page, name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log(`[shot] ${name}.png`)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
await page.getByRole('button', { name: '2', exact: true }).click()
await page.getByRole('button', { name: /入\s*局/ }).click()
await page.waitForTimeout(4200)

// 选第一组，连续抽牌直到无法再抽（五小龙或爆牌），在关键倍率截图
const tiersSeen = new Set()
for (let i = 0; i < 4; i++) {
  await page.locator('.hand-panel').first().click()
  await page.waitForTimeout(250)
  const btn = page.getByRole('button', { name: /抽\s*牌/ })
  if (!(await btn.isEnabled().catch(() => false))) break
  await btn.click()
  // 等待倍率事件回放完成
  await page.waitForFunction(
    (prev) => {
      const s = window.__fd.getState()
      return !s.busy && s.display.hands[0].multiplier !== prev
    },
    i === 0 ? 1 : (i + 1) * 2,
    { timeout: 8000 },
  ).catch(() => {})
  const mult = await page.evaluate(() => window.__fd.getState().display.hands[0].multiplier)
  const tier = mult >= 32 ? 5 : mult >= 16 ? 4 : mult >= 8 ? 3 : mult >= 4 ? 2 : mult >= 2 ? 1 : 0
  if (!tiersSeen.has(tier) && tier >= 2) {
    tiersSeen.add(tier)
    await page.waitForTimeout(700)
    await shot(page, `10-pressure-tier-${tier}-x${mult}`)
  }
  const status = await page.evaluate(() => window.__fd.getState().display.hands[0].status)
  if (status !== 'ACTIVE') {
    console.log('手牌结束：', status)
    break
  }
}
await page.waitForTimeout(600)
await shot(page, '11-pressure-final')
await browser.close()
