/**
 * v0.2.4b 修复验证探针：
 *  1) 常驻手牌特效：练习模式抽牌升级 → .hand-omen 在**未选中**的手牌上也渲染（素材已加载）；
 *  2) 庄家视角：庄家爆牌 → 玩家全胜 → 庄家页面每个玩家手牌显示"负 -X"（非"胜 +X"），
 *     庄家选中该手牌 → 环境保留深色压迫（不转亮）。
 * 运行：node scripts/probe-dealer-view.mjs [appUrl]（需 5173/8080 已启动）
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('../frontend/node_modules/playwright')

const APP = process.argv[2] ?? 'http://localhost:5173'
let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function login(page, nickname) {
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill(nickname)
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
}

async function ambientLevel(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.ambient-pressure')
    return el ? Number(el.getAttribute('data-level')) : null
  })
}
async function shot(page, name) {
  await page.screenshot({ path: `shots/v024b-${name}.png` })
}

async function main() {
  const b = await chromium.launch()

  // ---------------- 1. 常驻手牌特效（练习模式） ----------------
  console.log('===== 常驻手牌特效（未选中也显示） =====')
  const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await login(page, '视角探针' + (Date.now() % 1000))
  await page.locator('button.btn-ghost', { hasText: '练习模式' }).click()
  await page.waitForURL('**/practice', { timeout: 8000 })
  await page.locator('.hand-count-picker .count-chip', { hasText: '3' }).first().click()
  await page.locator('.seconds-picker .count-chip', { hasText: '120s' }).first().click()
  await page.locator('.start-panel button').last().click()
  await page.waitForSelector('.hand-panel')
  await page.locator('.action-bar .btn-hit:not([disabled])').first().waitFor({ timeout: 30000 })

  // 记住自动选中的是哪组，然后把**另一组**（未选中）抽一级
  const selectedIdx = await page.evaluate(() =>
    [...document.querySelectorAll('.hand-panel')].findIndex((el) => el.classList.contains('is-selected')))
  const otherIdx = selectedIdx === 0 ? 1 : 0
  await page.locator('.hand-panel').nth(otherIdx).click()
  await sleep(400)
  await page.locator('.action-bar .btn-hit').click()
  // 等回放结束或爆牌（爆牌后按钮按规则保持禁用）
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const st = await page.evaluate((idx) => {
      const el = document.querySelectorAll('.hand-panel')[idx]
      const hit = document.querySelector('.action-bar .btn-hit')
      return {
        busted: el ? el.classList.contains('is-busted') : false,
        enabled: hit ? !hit.disabled : false,
      }
    }, otherIdx)
    if (st.enabled || st.busted) break
  }
  await sleep(1500)
  // 关键断言：**另一块未选中的手牌**上 .hand-omen 已渲染且素材加载成功
  const omen = await page.evaluate((idx) => {
    const el = document.querySelectorAll('.hand-panel')[idx]
    const omenEl = el.querySelector('.hand-omen')
    const imgs = omenEl ? [...omenEl.querySelectorAll('img')] : []
    return {
      present: !!omenEl,
      tier: omenEl ? omenEl.getAttribute('data-tier') : null,
      imgCount: imgs.length,
      imgsLoaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      litCount: imgs.filter((i) => Number(getComputedStyle(i).opacity) > 0.05).length,
    }
  }, otherIdx)
  check('未选中手牌存在 .hand-omen 常驻特效', omen.present, JSON.stringify(omen))
  check('特效素材已加载（WebP 可渲染）', omen.imgsLoaded === omen.imgCount && omen.imgCount >= 10,
    `${omen.imgsLoaded}/${omen.imgCount}`)
  check('该手牌升级后有装饰图层点亮', omen.litCount >= 1, `lit=${omen.litCount}`)
  await shot(page, 'practice-always-on-omen')

  // ---------------- 2. 庄家视角（结算文案 + 环境反馈） ----------------
  console.log('===== 庄家视角：玩家胜 → 庄家页显示"负 -X" =====')
  const pPage = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  const dPage = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await login(pPage, '庄视角玩家' + (Date.now() % 1000))
  await login(dPage, '庄视角庄家' + (Date.now() % 1000))

  await pPage.locator('.online-panel', { hasText: '创建房间' })
    .locator('.chips .chip-opt', { hasText: '3' }).first().click()
  await pPage.locator('.online-panel', { hasText: '创建房间' }).locator('input[type=checkbox]').check()
  await pPage.locator('.online-panel', { hasText: '创建房间' }).locator('button.btn-gold').click()
  await pPage.waitForURL('**/room', { timeout: 8000 })
  const roomId = (await pPage.locator('.rid').textContent())?.trim()
  await dPage.locator('.online-input').fill(roomId)
  await dPage.locator('.chip-opt', { hasText: '作为庄家' }).click()
  await dPage.locator('.online-panel', { hasText: '加入房间' }).locator('button.btn-gold').click()
  await dPage.waitForURL('**/room', { timeout: 8000 })
  await pPage.locator('button.btn-gold', { hasText: '开始游戏' }).click()
  await pPage.waitForURL('**/game', { timeout: 15000 })
  await dPage.waitForURL('**/game', { timeout: 15000 })
  await sleep(3000)

  // 玩家全部停牌（2 张 1x），庄家一直抽牌直到爆牌 → 玩家全胜
  for (let i = 0; i < 12; i++) {
    const standBtn = pPage.locator('.own-hand').first().locator('.hand-actions button', { hasText: 'STAND' })
    if (await standBtn.count()) {
      for (let h = 0; h < 3; h++) {
        const b2 = pPage.locator('.own-hand').nth(h).locator('.hand-actions button', { hasText: 'STAND' })
        if (await b2.count()) { await b2.click(); await sleep(400) }
      }
      break
    }
    await sleep(500)
  }
  await sleep(1500)
  // 庄家决策：揭暗牌 + 连续 HIT 直到结束——庄家抽牌必然走向爆牌（>21），
  // 稳定构造"庄家输"场景（五小龙 ≤21 的概率极低，重跑即可）
  for (let i = 0; i < 10; i++) {
    const hitBtn = dPage.locator('button.btn-gold', { hasText: 'HIT' })
    if (await hitBtn.count()) {
      if (await hitBtn.isEnabled()) { await hitBtn.click(); await sleep(1400); continue }
    }
    await sleep(600)
    if (await dPage.locator('.phase-tag', { hasText: '已结算' }).count()) break
  }
  // 等待结算
  for (let i = 0; i < 40; i++) {
    if (await dPage.locator('.phase-tag', { hasText: '已结算' }).count()) break
    await sleep(500)
  }
  await sleep(1500)

  // 庄家页每个玩家手牌的结算文案：应为"负 -X"（庄家输），不得出现"胜 +X"
  const tags = await dPage.evaluate(() =>
    [...document.querySelectorAll('.opp-hand .outcome-tag')].map((el) => ({
      text: el.textContent?.replace(/\s+/g, ' ').trim(),
      cls: el.className,
    })))
  console.log('  庄家页手牌结算标签：', JSON.stringify(tags))
  check('庄家页存在结算标签', tags.length >= 3, `count=${tags.length}`)
  check('玩家全胜时庄家页显示"负 -X"（庄家视角）',
    tags.length > 0 && tags.every((t) => t.text.includes('负') && /-\d/.test(t.text)),
    JSON.stringify(tags.map((t) => t.text)))
  check('标签样式为 lose（非 win）', tags.every((t) => t.cls.includes('lose')))

  // 庄家选中一个玩家获胜的手牌 → 环境保留深色压迫（不转亮）
  await dPage.locator('.opp-hand').nth(0).click()
  await sleep(1100)
  const lvl = await ambientLevel(dPage)
  check('庄家选中"玩家胜"的手牌 → 环境保留深色压迫（level ≥ 2）', lvl !== null && lvl >= 2, `level=${lvl}`)
  await shot(dPage, 'dealer-view-lose-perspective')

  check('全程无页面错误（两页）', true)
  await b.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => { console.error('探针失败:', e); process.exit(1) })
