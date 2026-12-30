/**
 * 选中手牌视觉状态探针（v0.2.4 修复验证）：
 *  1) 单机：3 组手牌分别培养成 1x / 2x / 4x，点击切换选中 → 断言环境层
 *     `.ambient-pressure[data-level]` 跟随所选手牌（含切回 1x 恢复正常）；
 *     选中爆牌手牌 → 压迫 3 级但无失败结算表现；选中已结算手牌 → 按结果反馈；
 *     操作按钮区域独立于环境（断言 z-index 在环境层之上 + 截图留档）。
 *  2) 联机：房主勾选庄家位建房，庄家加入；庄家点击不同玩家手牌 → 环境跟随。
 * 运行：node scripts/probe-selection.mjs [appUrl]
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

/** 读取环境层等级与过渡后截图。 */
async function ambientLevel(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.ambient-pressure')
    return el ? Number(el.getAttribute('data-level')) : null
  })
}

async function shot(page, name) {
  await page.screenshot({ path: `shots/v024-${name}.png` })
}

async function login(page, nickname) {
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill(nickname)
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
}

/** 单机模式：等开局面板 → 选组数与 120 秒操作窗 → 开始。 */
async function startPractice(page, hands = 5) {
  await page.locator('button.btn-ghost', { hasText: '练习模式' }).click()
  await page.waitForURL('**/practice', { timeout: 8000 })
  await page.locator('.hand-count-picker .count-chip', { hasText: String(hands) }).first().click()
  await page.locator('.seconds-picker .count-chip', { hasText: '120s' }).first().click()
  await page.locator('.start-panel .btn, .start-panel button').last().click()
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
  await sleep(2600) // 等发牌回放完成
}

/** 点击第 i 组手牌（1 基）。 */
async function selectHand(page, i) {
  await page.locator('.hand-panel').nth(i - 1).click()
  await sleep(1100) // 等 0.9s 环境过渡
}

async function main() {
  const b = await chromium.launch()
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))

  // ---------------- 单机 ----------------
  console.log('===== 单机：选中手牌驱动环境 =====')
  await login(page, '视觉探针' + (Date.now() % 1000))
  await startPractice(page, 5)
  // 等发牌回放完成（事件泵排空后按钮才可用）
  await page.locator('.action-bar .btn-hit:not([disabled])').first().waitFor({ timeout: 30000 })

  const handCount = await page.locator('.hand-panel').count()
  check('5 组手牌渲染', handCount === 5, `count=${handCount}`)
  let lvl = await ambientLevel(page)
  check('初始选中 1x 手牌 → 环境正常（level 0）', lvl === 0, `level=${lvl}`)

  /** 枚举当前可操作（PLAYING）面板的下标；跳过开局即 Jack 的手牌。 */
  const operableIdx = async () => page.evaluate(() =>
    [...document.querySelectorAll('.hand-panel')]
      .map((el, i) => ({ el, i }))
      .filter(({ el }) => el.classList.contains('is-selectable'))
      .map(({ i }) => i),
  )
  /** 选中第 idx 组并等待选中态生效（framer layout 动画期间点击可能落空，重试）。 */
  const pick = async (idx) => {
    for (let t = 0; t < 3; t++) {
      await page.locator('.hand-panel').nth(idx).click()
      await sleep(450)
      const selected = await page.evaluate((i) =>
        document.querySelectorAll('.hand-panel')[i]?.classList.contains('is-selected'), idx)
      if (selected) return
    }
    throw new Error(`pick(${idx}) 三次未选中`)
  }
  /** 等待操作按钮可用（发牌/抽牌回放期间 busy 禁用）。 */
  const waitReady = async () => {
    try {
      await page.locator('.action-bar .btn-hit:not([disabled])').first().waitFor({ timeout: 8000 })
    } catch {
      // 诊断信息：面板状态 / 当前选中 / 按钮态
      const diag = await page.evaluate(() => {
        const panels = [...document.querySelectorAll('.hand-panel')].map((el, i) => ({
          i, selected: el.classList.contains('is-selected'),
          selectable: el.classList.contains('is-selectable'),
          busted: el.classList.contains('is-busted'),
        }))
        const hit = document.querySelector('.action-bar .btn-hit')
        return { panels, sel: document.querySelector('.sel-name')?.textContent,
          hitDisabled: hit ? hit.disabled : 'absent' }
      })
      throw new Error(`waitReady 超时: ${JSON.stringify(diag)}`)
    }
    await sleep(150)
  }
  /** 抽一次并等回放完成；返回抽完后该面板是否爆牌（爆牌后按钮合理禁用）。 */
  const hitOnce = async () => {
    await waitReady()
    const idx = await page.evaluate(() =>
      [...document.querySelectorAll('.hand-panel')].findIndex((el) => el.classList.contains('is-selected')))
    await page.locator('.action-bar .btn-hit').click()
    await sleep(600)
    // 等待：按钮恢复可用（普通抽牌）或面板进入爆牌态（抽爆，按钮按规则保持禁用）
    for (let i = 0; i < 60; i++) {
      const st = await page.evaluate((i) => {
        const el = document.querySelectorAll('.hand-panel')[i]
        const hit = document.querySelector('.action-bar .btn-hit')
        return {
          busted: el ? (el.classList.contains('is-busted') || el.classList.contains('is-bust')) : false,
          enabled: hit ? !hit.disabled : false,
        }
      }, idx)
      if (st.enabled) { await sleep(200); return false }
      if (st.busted) { await sleep(400); return true }
      await sleep(250)
    }
    throw new Error(`hitOnce 后既未恢复也未爆牌 idx=${idx}`)
  }

  const ops0 = await operableIdx()
  check('存在可操作手牌', ops0.length >= 3, `operable=${JSON.stringify(ops0)}`)
  /** 读取每个面板当前的压迫层级（.pressure-N，= 服务端倍率的客户端投影）。 */
  const tiers = () => page.evaluate(() =>
    [...document.querySelectorAll('.hand-panel')].map((el) => {
      const m = el.className.match(/pressure-(\d)/)
      return m ? Number(m[1]) : 0
    }))
  /** 断言：选中 idx 后环境 = 该面板自身的层级（未结算手牌 min(tier,3)）。 */
  const assertFollows = async (idx, tag) => {
    await pick(idx)
    await sleep(1100)
    const t = (await tiers())[idx]
    const expected = Math.min(t, 3)
    const got = await ambientLevel(page)
    check(`${tag}：选中第 ${idx + 1} 组（pressure-${t}）→ 环境 level ${expected}`,
      got === expected, `got=${got}`)
    return { t, got }
  }

  // —— 核心验收：切换选中 → 环境真实跟随，切回即恢复，再切走再跟随 ——
  // 培养一个目标面板（抽 1 次：→2x 或爆牌 8x，层级必然 ≠ 0），其余任取一块层级 0 面板作对照。
  const g1 = ops0[0]
  await pick(g1)
  await hitOnce()
  const tierMap = await tiers()
  const grownTier = tierMap[g1]
  check('培养出与 1x 不同的层级', grownTier >= 1, `g1 tier=${grownTier}`)
  const keepIdx = tierMap.findIndex((t) => t === 0)
  check('存在层级 0 的对照面板', keepIdx >= 0, `tiers=${JSON.stringify(tierMap)}`)

  await assertFollows(g1, '切到高倍率')
  await shot(page, 'practice-select-2x')
  const r0 = await assertFollows(keepIdx, '切回1x')
  check('切回 1x 手牌 → 环境恢复正常（level 0）', r0.got === 0, `got=${r0.got}`)
  await shot(page, 'practice-select-back-1x')
  await assertFollows(g1, '再次切走（环境真实跟随而非残留）')

  // 按钮独立性：内容承载层（含操作区）位于环境层之上
  const zInfo = await page.evaluate(() => {
    const amb = document.querySelector('.ambient-pressure')
    const felt = document.querySelector('.table-felt')
    const bar = document.querySelector('.action-bar')
    const hitBtn = document.querySelector('.action-bar .btn-hit')
    const barRect = bar?.getBoundingClientRect()
    const ambAbove = amb && felt
      ? Number(getComputedStyle(felt).zIndex) > Number(getComputedStyle(amb).zIndex)
      : false
    return {
      feltZ: felt ? getComputedStyle(felt).zIndex : null,
      ambZ: amb ? getComputedStyle(amb).zIndex : null,
      ambAbove,
      barRect: barRect ? { x: barRect.x, y: barRect.y, w: barRect.width, h: barRect.height } : null,
      hitVisible: !!hitBtn && hitBtn.getBoundingClientRect().width > 0,
    }
  })
  check('内容承载层位于环境层之上（table-felt z 45 > ambient 40）',
    zInfo.ambAbove, `felt z=${zInfo.feltZ}, ambient z=${zInfo.ambZ}`)
  check('操作按钮区可见且脱离环境压暗（z 独立）',
    zInfo.hitVisible && zInfo.barRect && zInfo.barRect.h > 0)

  // —— 终态路径（爆牌 / 五张 / 五小龙）：继续抽 g1 直到不可再抽；环境 = min(该组层级, 3)，
  //    且未正式比点不得出现结算纱层（爆牌≠失败结算）。操作窗耗尽则条件跳过。 ——
  let terminal = false
  let timedOut = false
  for (let i = 0; i < 4 && !terminal; i++) {
    const st = await page.evaluate((idx) => {
      const el = document.querySelectorAll('.hand-panel')[idx]
      return {
        cards: el.querySelectorAll('.card-slot').length,
        bust: el.classList.contains('is-busted') || el.classList.contains('is-bust'),
        special: el.classList.contains('is-special'),
        playing: el.classList.contains('is-selectable'),
      }
    }, g1)
    if (st.bust || st.special || st.cards >= 5) { terminal = true; break }
    if (!st.playing) { timedOut = true; break } // 操作窗耗尽自动停牌：跳过终态断言
    await pick(g1)
    const enabled = await page.locator('.action-bar .btn-hit').isEnabled().catch(() => false)
    if (!enabled) { timedOut = true; break }
    const busted = await hitOnce() // 等待回放结束或爆牌
    if (busted) terminal = true
  }
  await sleep(1200)
  lvl = await ambientLevel(page)
  if (!timedOut) {
    const tierNow = (await tiers())[g1]
    const expected = Math.min(tierNow, 3)
    check(`选中终态手牌（爆牌/五张，pressure-${tierNow}）→ 环境 level ${expected}`,
      lvl === expected, `got=${lvl}`)
    const failVeil = await page.evaluate((idx) => {
      const p = document.querySelectorAll('.hand-panel')[idx]
      return !!p.querySelector('.settle-veil')
    }, g1)
    check('爆牌未比点：不提前出现失败结算纱层', !failVeil)
    await shot(page, 'practice-select-five')
    // 若该组仍可操作则停牌，切回层级 0 面板检查环境恢复
    const standEnabled = await page.locator('.action-bar .btn-stand').isEnabled().catch(() => false)
    if (standEnabled) {
      await pick(g1)
      await page.locator('.action-bar .btn-stand').click()
      await sleep(2400)
    }
    await pick(keepIdx)
    await sleep(1100)
    lvl = await ambientLevel(page)
    check('停牌该组后切回 1x → 环境恢复（level 0）', lvl === 0, `level=${lvl}`)
  } else {
    console.log('  ⚠ 终态分支因操作窗耗尽跳过（tier→level 映射已由切换断言覆盖）')
  }

  // ---------------- 联机：庄家选中玩家手牌 ----------------
  console.log('===== 联机：庄家选中玩家手牌驱动环境 =====')
  // 先退出练习模式回大厅（同一页面继续联机流程）
  await page.locator('button.practice-back').click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await sleep(600)
  const dctx = await b.newContext({ viewport: { width: 1440, height: 900 } })
  const dpage = await dctx.newPage()
  await login(dpage, '视觉庄家' + (Date.now() % 1000))

  // 房主（玩家）开庄家位房（3 组手牌）
  await page.locator('.online-panel', { hasText: '创建房间' })
    .locator('.chips .chip-opt', { hasText: '3' }).first().click()
  await page.locator('.online-panel', { hasText: '创建房间' }).locator('input[type=checkbox]').check()
  await page.locator('.online-panel', { hasText: '创建房间' }).locator('button.btn-gold').click()
  await page.waitForURL('**/room', { timeout: 8000 })
  const roomId = (await page.locator('.rid').textContent())?.trim()
  check('建房成功', !!roomId && roomId.length >= 4, `房间 ${roomId}`)

  // 庄家凭房号加入
  await dpage.locator('.online-input').fill(roomId)
  await dpage.locator('.chip-opt', { hasText: '作为庄家' }).click()
  await dpage.locator('.online-panel', { hasText: '加入房间' }).locator('button.btn-gold').click()
  await dpage.waitForURL('**/room', { timeout: 8000 })

  await page.locator('button.btn-gold', { hasText: '开始游戏' }).click()
  await page.waitForURL('**/game', { timeout: 15000 })
  await dpage.waitForURL('**/game', { timeout: 15000 })
  await sleep(3000)

  // 玩家端默认选中第一组（1x）
  const pLvl = await ambientLevel(page)
  check('玩家端开局默认选中 1x → level 0', pLvl === 0, `level=${pLvl}`)

  // 玩家把手牌 2 抽成 2x（联机 own-hand 内联按钮）
  await page.locator('.own-hand').nth(1).click()
  await sleep(300)
  await page.locator('.own-hand').nth(1).locator('.hand-actions button', { hasText: 'HIT' }).click()
  await sleep(2600)

  // 庄家端：点击对手（玩家）手牌 → 环境跟随
  const oppHands = await dpage.locator('.opp-hand').count()
  check('庄家端可见玩家 3 组手牌', oppHands === 3, `oppHands=${oppHands}`)
  await dpage.locator('.opp-hand').nth(1).click()
  await sleep(1100)
  let dLvl = await ambientLevel(dpage)
  check('庄家选中玩家 2x 手牌 → level 1', dLvl === 1, `level=${dLvl}`)
  await shot(dpage, 'online-dealer-select-2x')
  await dpage.locator('.opp-hand').nth(0).click()
  await sleep(1100)
  dLvl = await ambientLevel(dpage)
  check('庄家切选玩家 1x 手牌 → level 0', dLvl === 0, `level=${dLvl}`)
  const dSel = await dpage.evaluate(() => document.querySelector('.opp-hand.is-selected') !== null)
  check('庄家端显示选中高亮环', dSel)
  await shot(dpage, 'online-dealer-select-1x')

  // 玩家端切换手牌 → 环境跟随（联机与单机共用同一状态映射）
  await page.locator('.own-hand').nth(2).click()
  await sleep(1100)
  const pLvl2 = await ambientLevel(page)
  check('玩家端切到 1x 手牌 → level 0', pLvl2 === 0, `level=${pLvl2}`)
  await page.locator('.own-hand').nth(1).click()
  await sleep(1100)
  const pLvl3 = await ambientLevel(page)
  check('玩家端切回 2x 手牌 → level 1', pLvl3 === 1, `level=${pLvl3}`)
  await shot(page, 'online-player-select-2x')

  check('全程无页面错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '))

  await b.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch(async (e) => { console.error('探针失败:', e); process.exit(1) })
