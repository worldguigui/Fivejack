/**
 * UI 冒烟验证：用 Playwright 驱动真实浏览器完成一局游戏并截图。
 * 用法：node scripts/ui-drive.mjs [手牌组数]
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const OUT = '../shots'
fs.mkdirSync(OUT, { recursive: true })

const shot = async (page, name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log(`[shot] ${name}.png`)
}

async function main() {
  const handCount = Number(process.argv[2] ?? 5)
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })

  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)

  // 路由守卫：无 token 时先以游客身份登录，再进入练习模式
  if (await page.locator('.online-input').count() > 0) {
    await page.locator('.online-input').first().fill('UI 驱动游客')
    await page.getByRole('button', { name: /进入大厅/ }).click()
    await page.waitForTimeout(1200)
  }
  await page.goto('http://localhost:5173/practice', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)

  // 若服务端已有对局（刷新恢复），直接用指定组数开新局后刷新进入操作阶段
  const overlayCount = await page.locator('.start-panel').count()
  if (overlayCount === 0) {
    await page.evaluate((n) =>
      fetch('/api/game/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handCount: n, operationSeconds: 90 }),
      }).then((r) => r.json()), handCount)
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    await shot(page, '01-resumed-table')
  } else {
    await shot(page, '01-start-overlay')
    // 选择手牌组数
    await page.getByRole('button', { name: String(handCount), exact: true }).click()
    await shot(page, '02-start-selected')
    await page.getByRole('button', { name: /入\s*局/ }).click()
  }

  // 等待发牌动画（14 组时最长 ~9s）
  await page.waitForTimeout(2500)
  await shot(page, '03-dealing')
  await page.waitForTimeout(Math.max(0, handCount * 900))
  await shot(page, '04-table-after-deal')

  // 选中第二组并抽牌两次，观察倍率压迫效果
  const hands = page.locator('.hand-panel')
  const count = await hands.count()
  console.log(`手牌组数: ${count}`)
  const target = hands.nth(Math.min(1, count - 1))
  await target.click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: /抽\s*牌/ }).click()
  await page.waitForTimeout(1400)
  await shot(page, '05-after-hit1')
  await page.getByRole('button', { name: /抽\s*牌/ }).click()
  await page.waitForTimeout(1400)
  await shot(page, '06-after-hit2-multiplier')

  // 其余组全部停牌（动画回放期间按钮按设计禁用，需要重试）
  for (let i = 0; i < 60; i++) {
    const remaining = await page.evaluate(
      () => window.__fd.getState().display?.hands.filter((h) => h.status === 'PLAYING').length ?? 0,
    )
    if (remaining === 0) break
    const btn = page.getByRole('button', { name: /停\s*牌/ })
    if (await btn.isEnabled().catch(() => false)) {
      await btn.click()
    }
    await page.waitForTimeout(400)
  }
  await shot(page, '07-all-stood')

  // 庄家回合：等待自动步进直至结算（服务端自动推进 + 前端回放）
  await page.waitForFunction(
    () => window.__fd.getState().view?.phase === 'SETTLED',
    null,
    { timeout: 60000 },
  )
  // 等待回放排空，展示结算横幅
  await page.waitForFunction(() => !window.__fd.getState().busy, null, { timeout: 30000 })
  await page.waitForTimeout(800)
  await shot(page, '08-settlement')

  const settleText = await page.locator('.action-settled').textContent().catch(() => '(无)')
  console.log('结算:', settleText)
  console.log('页面错误:', errors.length ? errors.join(' | ') : '无')
  await browser.close()
  if (errors.length) process.exitCode = 2
}

main().catch((e) => {
  console.error('FAIL:', e)
  process.exit(1)
})
