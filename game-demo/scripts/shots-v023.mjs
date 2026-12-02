/**
 * v0.2.3 视觉验证截图（练习模式 + 联机模式）：
 * 逐级抽取 2x → 4x → 8x/12x，截取各倍率装饰等级的对比图；
 * 联机模式以两个游客身份开局，验证共享装饰与爆牌停牌交互。
 * 用法：node scripts/shots-v023.mjs（需 5173/8080 已启动）
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { chromium } = require('../frontend/node_modules/playwright')

const BASE = process.env.BASE || 'http://localhost:5173'
const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 练习模式：逐级抽牌并截图（1x/2x/4x/5 张终态）。 */
async function practiceShots(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  // /practice 有登录守卫：先以游客身份登录，再从大厅进入练习
  await page.goto(BASE + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill('练习截图' + Date.now() % 1000)
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page.waitForURL('**/practice', { timeout: 8000 })
  await page.locator('.count-chip', { hasText: '2' }).first().click()
  await page.locator('.btn-start').click()

  // 等待发牌回放完成：出现可操作手牌（含 Jack 结算的额外回放时长）
  const hitBtn = page.locator('.btn-hit')
  await page.locator('.hand-panel.is-selectable').first().waitFor({ timeout: 45000 })
  await sleep(4500) // 发牌回放收尾，环境处于 1x 基线
  await page.screenshot({ path: OUT + 'v023-practice-1x.png' })
  await page.locator('.hand-panel.is-selectable').first().click()
  await hitBtn.click({ timeout: 45000 })
  await sleep(2200)
  await page.screenshot({ path: OUT + 'v023-practice-2x.png' })

  // 连抽到 4 张（4x）
  await page.locator('.hand-panel.is-selectable').first().click()
  await hitBtn.click({ timeout: 45000 })
  await sleep(2200)
  await page.screenshot({ path: OUT + 'v023-practice-4x.png' })

  // 第三抽：可能 8x（爆）或 12x（五小龙）；已爆牌时 HIT 被禁用（新交互）
  const hitDisabled = await hitBtn.isDisabled().catch(() => true)
  if (!hitDisabled) {
    await hitBtn.click({ timeout: 45000 })
    await sleep(2600)
  }
  await page.screenshot({ path: OUT + 'v023-practice-final.png' })

  // 剩余手牌全部停牌 → 庄家回合 → 结算（验证结算后视觉状态切换）
  for (let i = 0; i < 8; i++) {
    const enabled = await page.locator('.btn-stand').isEnabled().catch(() => false)
    if (!enabled) break
    await page.locator('.btn-stand').click({ timeout: 10000 }).catch(() => {})
    await sleep(900)
  }
  await sleep(14000) // 庄家逐步抽牌 + 结算回放
  await page.screenshot({ path: OUT + 'v023-practice-settled.png' })
  await page.close()
}

/** 联机模式：游客 A 建房开局、游客 B 观察（共享装饰一致性 + 状态脱敏）。 */
async function onlineShots(browser) {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const pa = await ctxA.newPage()
  const pb = await ctxB.newPage()
  if (process.env.WS_DEBUG) {
    for (const [tag, p] of [['A', pa], ['B', pb]]) {
      p.on('websocket', (ws) => {
        console.log(`[ws:${tag}] open`)
        ws.on('framereceived', (f) => console.log(`[ws:${tag}] <<<`, String(f.payload).slice(0, 120)))
        ws.on('framesent', (f) => console.log(`[ws:${tag}] >>>`, String(f.payload).slice(0, 120)))
        ws.on('close', () => console.log(`[ws:${tag}] closed`))
      })
    }
  }

  // 两个游客登录
  let suffix = Date.now() % 10000
  for (const [p, nick] of [[pa, '视野甲'], [pb, '视野乙']]) {
    await p.goto(BASE + '/', { waitUntil: 'networkidle' })
    await p.locator('.online-input').first().fill(nick + '-' + (suffix++))
    await p.locator('.btn-gold').first().click()
    await p.waitForURL('**/lobby', { timeout: 8000 })
  }

  // 甲建房：开启人类庄家位（5000 筹码的游客不能进系统庄桌），乙以玩家身份加入
  await pa.locator('input[type="checkbox"]').first().check()
  await pa.locator('button', { hasText: '创建' }).first().click()
  await pa.waitForURL('**/room', { timeout: 8000 })
  // 乙凭房号以庄家身份加入（房号显示在 .rid；5000 筹码必须人类庄桌）
  const rid = (await pa.locator('.rid').first().textContent())?.trim()
  console.log('房号:', rid, '乙 URL:', pb.url())
  await pb.waitForURL('**/lobby', { timeout: 8000 })
  const joinInput = pb.locator('.online-input').first()
  await joinInput.fill('')
  await joinInput.pressSequentially(rid ?? '', { delay: 60 })
  await pb.locator('.chip-opt', { hasText: '作为庄家' }).first().click()
  console.log('乙输入房号:', await joinInput.inputValue())
  try {
    await pb.locator('button', { hasText: '加入' }).first().click({ timeout: 6000 })
  } catch (e) {
    await pb.screenshot({ path: OUT + 'debug-join-fail.png' })
    console.error('加入点击失败，已截图 debug-join-fail.png；按钮禁用=',
      await pb.locator('button', { hasText: '加入' }).first().isDisabled().catch(() => '?'))
    throw e
  }
  await pb.waitForURL('**/room', { timeout: 10000 }).catch(async (e) => {
    console.error('乙未进入房间：body 摘要=', (await pb.locator('body').innerText()).slice(0, 200).replace(/\n/g, ' | '))
    throw e
  })
  console.log('乙已加入房间', rid)
  await pa.locator('.btn-gold', { hasText: '开始游戏' }).first().click()
  await sleep(7000)
  await pa.screenshot({ path: OUT + 'v023-online-player-deal.png' })
  await pb.screenshot({ path: OUT + 'v023-online-dealer-view-deal.png' })

  // 甲（玩家）抽可操作手牌到 3 张（2x 联机表现）；Jack 手牌无操作按钮，跳过
  const hitBtnA = pa.locator('.own-hand .btn-gold', { hasText: '抽牌' }).first()
  await hitBtnA.click({ timeout: 45000 })
  await sleep(2500)
  await pa.screenshot({ path: OUT + 'v023-online-2x.png' })
  await pb.screenshot({ path: OUT + 'v023-online-dealer-view-2x.png' })

  // 连抽直到爆牌：HIT 应被禁用（只能停牌），庄家视图不得出现爆牌信息
  for (let i = 0; i < 3; i++) {
    const btn = pa.locator('.own-hand .btn-gold', { hasText: '抽牌' }).first()
    const disabled = await btn.isDisabled().catch(() => true)
    if (disabled) break
    await btn.click()
    await sleep(2200)
  }
  await pa.screenshot({ path: OUT + 'v023-online-busted.png' })
  await pb.screenshot({ path: OUT + 'v023-online-dealer-view-busted.png' })

  await ctxA.close()
  await ctxB.close()
}

/** 5 张终态专项：连抽 3 次到 5 张，捕获 8x（爆牌）/ 12x（五小龙）装饰。 */
async function tier45Shots(browser) {
  const have = { 8: false, 12: false }
  for (let attempt = 0; attempt < 12 && (!(have[8] && have[12])); attempt++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(BASE + '/', { waitUntil: 'networkidle' })
      await page.locator('.online-input').first().fill('层级截图' + attempt)
      await page.locator('.btn-gold').first().click()
      await page.waitForURL('**/lobby', { timeout: 8000 })
      await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
      await page.waitForURL('**/practice', { timeout: 8000 })
      await page.locator('.count-chip', { hasText: '2' }).first().click()
      await page.locator('.btn-start').click()
      await page.locator('.hand-panel.is-selectable').first().waitFor({ timeout: 45000 })
      await page.locator('.hand-panel.is-selectable').first().click()
      const hitBtn = page.locator('.btn-hit')
      let mult = null
      let badge = ''
      // 第一组 + 第二组各试 3 抽：任一组凑满 5 张即 8x/12x
      for (let handIdx = 0; handIdx < 2 && mult === null; handIdx++) {
        // 爆牌未停牌的手牌仍是 is-selectable（可选中停牌）——凑 5 张必须选未爆牌的手牌
        const target = page.locator('.hand-panel.is-selectable:not(.is-busted)').first()
        if ((await target.count()) === 0) break
        await target.click()
        await sleep(400)
        for (let i = 0; i < 3; i++) {
          // 发牌回放期间 HIT 短暂禁用（busy），click 自动等待；终态（爆/五龙）后长期禁用则超时跳出
          try {
            await hitBtn.click({ timeout: 9000 })
          } catch {
            break
          }
          await sleep(2300)
        }
        badge = await page.locator('.hand-panel.is-selected .multiplier-badge')
          .first().textContent().catch(() => '')
        mult = String(badge).includes('12') ? 12 : String(badge).includes('8') ? 8 : null
      }
      console.log(`attempt ${attempt}: badge=${badge} → ${mult}`)
      if (mult === 12 && !have[12]) {
        have[12] = true
        await sleep(1200)
        await page.screenshot({ path: OUT + 'v023-practice-12x-fivedragon.png' })
      } else if (mult === 8 && !have[8]) {
        have[8] = true
        await sleep(1200)
        await page.screenshot({ path: OUT + 'v023-practice-8x-bust.png' })
      }
    } catch (e) {
      console.warn(`attempt ${attempt} 失败：${String(e).slice(0, 120)}`)
    } finally {
      await page.close()
    }
  }
  console.log('tier45 完成：', have)
}

async function main() {
  const mode = process.argv[2] ?? 'all'
  const browser = await chromium.launch()
  try {
    if (mode === 'practice' || mode === 'all') await practiceShots(browser)
    if (mode === 'tier45' || mode === 'all') await tier45Shots(browser)
    if (mode === 'online' || mode === 'all') await onlineShots(browser)
    console.log('截图完成 →', OUT)
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
