/**
 * 手牌区滚动探针（v0.2.5）：单人模式多组手牌在小视口下不再被裁切——
 * `.hands-zone` 始终可滚动（overflow-y auto），断言滚动条按需出现。
 * 运行：先起 vite，node scripts/probe-hands-scroll.mjs [appUrl]（无需后端）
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

const upCard = (suit, rank) => ({ suit, rank, faceUp: true })
const hiddenCard = { suit: null, rank: null, faceUp: false }

function handView(id, cards) {
  return { id, cards, visiblePoints: 9, multiplier: 1, status: 'PLAYING', busted: false, settled: false, result: null }
}

function buildView(gameId, handCount) {
  const hands = Array.from({ length: handCount }, (_, i) =>
    handView(`hand-${i + 1}`, [upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN')]))
  return {
    gameId,
    phase: 'OPERATION',
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 12, withJokers: true },
    viewerPlayerId: 'player-1',
    dealer: {
      handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
      multiplier: 1, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
    },
    player: { id: 'player-1', name: '测试玩家', balance: 5000, hands },
    countdown: { deadlineEpochMs: Date.now() + 120000, remainingMs: 120000, durationMs: 120000, timedOut: false },
    eventCursor: 1,
    deckRemaining: 44,
    tablePlayers: undefined,
    humanDealerId: null,
    compareCandidates: [],
    newEvents: [{ type: 'GameStarted', gameId, handCount, baseBet: 100, operationSeconds: 120, operationDeadlineMs: Date.now() + 120000 }],
  }
}

async function run() {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } }) // 小视口：放大溢出概率

  let startResponse = null
  let stateResponse = null

  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'tok', uid: 'u-probe', nickname: '滚动探针', balance: 5000 }),
  }))
  await page.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/game/start', (route) => route.fulfill({
    contentType: 'application/json', body: JSON.stringify(startResponse),
  }))
  await page.route('**/api/game/state*', (route) => route.fulfill({
    contentType: 'application/json', body: JSON.stringify(stateResponse),
  }))

  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill('滚动探针')
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page.waitForURL('**/practice', { timeout: 8000 })

  // 10 组手牌 + 小视口：必然溢出 → 滚动条出现、无面板被裁切
  startResponse = buildView('g-scroll-10', 10)
  stateResponse = { ...startResponse, newEvents: [] }
  await page.locator('.hand-count-picker .count-chip', { hasText: '10' }).first().click({ force: true })
  await page.locator('.btn-start').click({ force: true })
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
  await sleep(2500) // 等事件泵对齐快照

  const scroll = await page.evaluate(() => {
    const zone = document.querySelector('.hands-zone')
    if (!zone) return null
    return {
      overflowY: getComputedStyle(zone).overflowY,
      scrollable: zone.scrollHeight > zone.clientHeight,
    }
  })
  console.log('10 组手牌 · 小视口（900×640）')
  check('S1 hands-zone 可滚动（overflow-y auto）', scroll?.overflowY === 'auto', JSON.stringify(scroll?.overflowY))
  check('S2 内容溢出时出现滚动（scrollHeight > clientHeight）', scroll?.scrollable === true)
  await page.screenshot({ path: 'shots/v025b-practice-scroll-10hands.png' })

  // 滚动到底：最后一组手牌完整可见（滚动能到达 = 无面板被真正裁切）
  await page.evaluate(() => {
    const zone = document.querySelector('.hands-zone')
    zone.scrollTop = zone.scrollHeight
  })
  await sleep(500)
  const bottom = await page.evaluate(() => {
    const zone = document.querySelector('.hands-zone')
    const panels = document.querySelectorAll('.hand-panel')
    const last = panels[panels.length - 1]
    const r = last.getBoundingClientRect()
    const z = zone.getBoundingClientRect()
    return {
      atBottom: zone.scrollTop + zone.clientHeight >= zone.scrollHeight - 2,
      lastFullyVisible: r.bottom <= z.bottom + 2 && r.top >= z.top - 2,
    }
  })
  check('S3 滚动条可到达底部', bottom?.atBottom === true, JSON.stringify(bottom))
  check('S4 滚动到底后最后一组完整可见（无裁切）', bottom?.lastFullyVisible === true)
  await page.screenshot({ path: 'shots/v025b-practice-scroll-bottom.png' })

  // 2 组手牌：大视口（1440×900）下内容放得下，不出现滚动
  await page.setViewportSize({ width: 1440, height: 900 })
  startResponse = buildView('g-scroll-2', 2)
  stateResponse = { ...startResponse, newEvents: [] }
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
  await sleep(2500)
  const calm = await page.evaluate(() => {
    const zone = document.querySelector('.hands-zone')
    return { scrollable: zone.scrollHeight > zone.clientHeight, panels: document.querySelectorAll('.hand-panel').length }
  })
  console.log('2 组手牌 · 同视口')
  check('S5 少量手牌无滚动（布局不受影响）', calm?.scrollable === false && calm?.panels === 2, JSON.stringify(calm))

  await browser.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  console.error('探针异常:', e)
  process.exit(1)
})
