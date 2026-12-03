/**
 * Jack 亮银圣剑探针（v0.2.5 可见性规则 + 动画生命周期验证）：
 * 用 Playwright route 拦截练习模式 API，构造受控的服务端快照（不改产品代码），
 * 驱动**真实的**前端渲染管线验证：
 *   A1  庄家暗牌阶段（快照无 JACK 标记）：庄家区无圣剑、无 is-jack（玩家不可见）；
 *   B1  玩家 Jack 判定成立（JackFormed 事件回放）：该组手牌立即出现圣剑，
 *       另一组普通手牌不出现（多组手牌特效正确关联、互不覆盖）；
 *   C1  庄家正式明牌（DealerBlackjack 公开事件）：玩家端庄家区出现圣剑 + is-jack；
 *   C2  圣剑常驻：显现动画完成后保持可见、不重复入场；
 *   C3  重复快照（同游标重复消息）：圣剑不重建、入场动画不重播；
 *   D1  页面刷新恢复：已公开的双组玩家 Jack + 庄家 Jack 圣剑全部恢复、互不覆盖；
 *   D2  纵深防御：快照异常携带 dealer.status='JACK' 但未明牌 → 玩家端仍不渲染圣剑。
 * 运行：先起 vite（npm run dev），再 node scripts/probe-jack-sword.mjs [appUrl]
 * （无需后端：auth/game API 全部由本脚本 mock）
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { chromium } = require('../frontend/node_modules/playwright')

const APP = process.argv[2] ?? 'http://localhost:5173'
const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
mkdirSync(OUT, { recursive: true })

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 轮询等待条件成立（前端轮询 900ms 一拍）。 */
async function waitFor(desc, fn, timeout = 12000) {
  const deadline = Date.now() + timeout
  let last = null
  while (Date.now() < deadline) {
    last = await fn()
    if (last && last.ok) return last
    await sleep(300)
  }
  return { ok: false, detail: `timeout: ${desc}${last ? ` — ${last.detail}` : ''}` }
}

const hiddenCard = { suit: null, rank: null, faceUp: false }
const upCard = (suit, rank) => ({ suit, rank, faceUp: true })

function handView(id, cards, extra = {}) {
  return {
    id, cards,
    visiblePoints: 0,
    multiplier: 1,
    status: 'PLAYING',
    busted: false,
    settled: false,
    result: null,
    ...extra,
  }
}

/** 构造练习模式 GameView（与后端 JSON 契约一致）。 */
function buildView({ gameId, eventCursor, newEvents, dealer, hands, phase = 'OPERATION', balance = 5000 }) {
  return {
    gameId,
    phase,
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
    viewerPlayerId: 'player-1',
    dealer,
    player: { id: 'player-1', name: '测试玩家', balance, hands },
    countdown: phase === 'OPERATION'
      ? { deadlineEpochMs: Date.now() + 120000, remainingMs: 120000, durationMs: 120000, timedOut: false }
      : null,
    eventCursor,
    deckRemaining: 44,
    tablePlayers: undefined,
    humanDealerId: null,
    compareCandidates: [],
    newEvents,
  }
}

async function dealerSwordCount(page) {
  return page.locator('.dealer-area .jack-sword').count()
}
async function dealerIsJack(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.dealer-area')
    return el ? el.classList.contains('is-jack') : null
  })
}
/** 某手牌面板内的圣剑数（按面板内文字/次序定位）。 */
async function handSwordCount(page, index) {
  return page.evaluate((idx) => {
    const panels = document.querySelectorAll('.hand-panel')
    const panel = panels[idx]
    return panel ? panel.querySelectorAll('.jack-sword').length : -1
  }, index)
}
/** 入场动画是否已完整播放过（finished 且未重播）。 */
async function swordArrivalState(page, scope) {
  return page.evaluate((sel) => {
    const root = sel === 'dealer' ? document.querySelector('.dealer-area') : document.querySelectorAll('.hand-panel')[sel]
    const img = root?.querySelector('.jack-sword-img')
    if (!img) return { present: false }
    const arrival = img.getAnimations().find((a) => a.animationName === 'sword-arrival')
    const loaded = img.naturalWidth > 0
    return {
      present: true, loaded,
      arrival: arrival ? arrival.playState : 'missing',
      count: root.querySelectorAll('.jack-sword-img').length,
    }
  }, scope)
}

async function run() {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

  // ---- 受控“服务端”：route mock，产品代码零改动 ----
  // state 快照开局前保持 null：练习模式挂载即轮询（刷新恢复语义），
  // 若挂载即返回完整快照会把开局面板提前关掉，与“点击开始”形成竞态。
  const GAME_ID = 'g-probe-jack'
  let startResponse = null
  let stateResponse = null

  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'probe-token', uid: 'u-probe', nickname: '圣剑探针', balance: 5000 }),
  }))
  await page.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/game/start', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(startResponse),
  }))
  await page.route('**/api/game/state*', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(stateResponse),
  }))

  // ---- 场景 A：庄家暗牌阶段（庄 = A♥K♦ 21 → 服务端快照不含任何 JACK 标记） ----
  startResponse = buildView({
    gameId: GAME_ID,
    eventCursor: 11,
    newEvents: [
      { type: 'GameStarted', gameId: GAME_ID, handCount: 2, baseBet: 100, operationSeconds: 120, operationDeadlineMs: Date.now() + 120000 },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 0, card: { suit: 'SPADES', rank: 'TWO' } },
      { type: 'CardDealt', handId: 'hand-2', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-2', cardIndex: 0, card: { suit: 'CLUBS', rank: 'THREE' } },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 1, card: { suit: 'HEARTS', rank: 'SEVEN' } },
      { type: 'CardDealt', handId: 'hand-2', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-2', cardIndex: 1, card: { suit: 'DIAMONDS', rank: 'FIVE' } },
    ],
    dealer: {
      handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
      multiplier: 1, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
    },
    hands: [
      handView('hand-1', [upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN')], { visiblePoints: 9 }),
      handView('hand-2', [upCard('CLUBS', 'THREE'), upCard('DIAMONDS', 'FIVE')], { visiblePoints: 8 }),
    ],
  })
  // 登录 → 大厅 → 练习模式 → 开局
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill('圣剑探针')
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page.waitForURL('**/practice', { timeout: 8000 })
  await page.locator('.hand-count-picker .count-chip', { hasText: '2' }).first().click()
  await page.locator('.btn-start').click()
  // 开局后再供给无事件的权威快照（挂载轮询不会抢先关掉开局面板）
  stateResponse = { ...startResponse, newEvents: [] }
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
  // 等发牌回放完成（11 个事件 × 回放节奏）
  await sleep(9000)

  console.log('A. 庄家暗牌阶段（庄家 Jack，玩家视角）')
  const a1 = await dealerSwordCount(page)
  check('A1 暗牌阶段庄家区无圣剑（玩家不可见）', a1 === 0, `count=${a1}`)
  const a2 = await dealerIsJack(page)
  check('A2 暗牌阶段庄家区无 is-jack 银框', a2 === false, `is-jack=${a2}`)
  await page.screenshot({ path: OUT + 'v025-practice-dealer-hole-phase.png' })

  // ---- 场景 B：玩家 Jack 判定成立（服务端公开 JackFormed + 即时结算） ----
  const jackResult = {
    outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1,
    amount: 400, playerDelta: 400, earlyComparison: false, note: 'Jack 固定收益',
  }
  stateResponse = buildView({
    gameId: GAME_ID,
    eventCursor: 14,
    newEvents: [
      { type: 'JackFormed', handId: 'hand-1', bonus: 400 },
      { type: 'HandSettled', handId: 'hand-1', outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, dealerDelta: -400, earlyComparison: false, note: 'Jack 固定收益' },
      { type: 'BalanceChanged', playerId: 'player-1', oldBalance: 5000, newBalance: 5400, delta: 400, reason: 'JACK_WIN' },
    ],
    dealer: {
      handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
      multiplier: 1, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
    },
    hands: [
      handView('hand-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-2', [upCard('CLUBS', 'THREE'), upCard('DIAMONDS', 'FIVE')], { visiblePoints: 8 }),
    ],
    balance: 5400,
  })

  console.log('B. 玩家 Jack 判定成立（即时公开）')
  const b1 = await waitFor('hand-1 圣剑出现', () =>
    handSwordCount(page, 0).then((c) => (c === 1 ? { ok: true } : { ok: false, detail: `count=${c}` })))
  check('B1 玩家 Jack 组立即出现圣剑（不等揭牌/比点）', b1.ok, b1.detail)
  const b2 = await handSwordCount(page, 1)
  check('B2 普通手牌组无圣剑（特效正确关联、不串组）', b2 === 0, `count=${b2}`)
  const b3 = await swordArrivalState(page, 0)
  check('B3 圣剑素材加载成功', b3.present && b3.loaded, JSON.stringify(b3))
  await sleep(400)
  await page.screenshot({ path: OUT + 'v025-practice-player-jack.png' })

  // ---- 场景 C：庄家正式明牌（DealerBlackjack 公开事件 → 玩家端圣剑 + 完整入场动画） ----
  const revealedDealer = {
    handId: 'dealer', cards: [upCard('HEARTS', 'ACE'), upCard('DIAMONDS', 'KING')],
    faceUpPoints: 21, fullPoints: 21, multiplier: 1, roundDelta: 0,
    cardCount: 2, holeRevealed: true, status: 'JACK', accountBalance: null,
  }
  const revealView = buildView({
    gameId: GAME_ID,
    eventCursor: 18,
    newEvents: [
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 0, card: { suit: 'HEARTS', rank: 'ACE' } },
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 1, card: { suit: 'DIAMONDS', rank: 'KING' } },
      { type: 'DealerHoleRevealed', total: 21 },
      { type: 'DealerBlackjack', total: 21 },
    ],
    dealer: revealedDealer,
    hands: [
      handView('hand-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-2', [upCard('CLUBS', 'THREE'), upCard('DIAMONDS', 'FIVE')], { visiblePoints: 8 }),
    ],
    balance: 5400,
  })
  stateResponse = revealView

  console.log('C. 庄家正式明牌（玩家视角圣剑显现）')
  const c1 = await waitFor('庄家区圣剑出现', () =>
    dealerSwordCount(page).then((c) => (c === 1 ? { ok: true } : { ok: false, detail: `count=${c}` })))
  check('C1 正式明牌后玩家端庄家区出现圣剑', c1.ok, c1.detail)
  const c2 = await dealerIsJack(page)
  check('C2 庄家区挂 is-jack 银框', c2 === true, `is-jack=${c2}`)
  // 等入场动画播完（1.1s）→ 常驻断言
  await sleep(1600)
  const c3 = await swordArrivalState(page, 'dealer')
  check('C3 入场动画完整播放且 finished（不被跳过）', c3.present && c3.arrival === 'finished', JSON.stringify(c3))
  check('C4 圣剑常驻可见（不消失、仅一把）', c3.count === 1, `count=${c3.count}`)
  await page.screenshot({ path: OUT + 'v025-practice-dealer-jack-revealed.png' })

  // ---- 场景 C3b：重复快照（同游标）→ 圣剑不重建、入场动画不重播 ----
  stateResponse = { ...revealView }
  await sleep(2200) // 跨两次轮询周期
  const c5 = await swordArrivalState(page, 'dealer')
  check('C5 重复消息后圣剑不重建、入场动画不重播', c5.present && c5.count === 1 && c5.arrival === 'finished', JSON.stringify(c5))
  const c6 = await handSwordCount(page, 0)
  check('C6 玩家 Jack 圣剑明牌后仍在（不中断）', c6 === 1, `count=${c6}`)

  // ---- 场景 D：页面刷新恢复（重连语义：首次接入按权威快照构建、不回放历史） ----
  console.log('D. 页面刷新恢复 + 纵深防御')
  // 先摆好快照再刷新：刷新后首拍 poll 走“首次接入直接构建”路径（无事件回放）
  stateResponse = buildView({
    gameId: GAME_ID,
    eventCursor: 18,
    newEvents: [],
    dealer: revealedDealer,
    hands: [
      handView('hand-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-2', [upCard('HEARTS', 'ACE'), upCard('HEARTS', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
    ],
    balance: 5800,
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
  const d1 = await waitFor('双组玩家圣剑恢复', () =>
    Promise.all([handSwordCount(page, 0), handSwordCount(page, 1), dealerSwordCount(page)])
      .then(([h1, h2, dl]) => (h1 === 1 && h2 === 1 && dl === 1
        ? { ok: true } : { ok: false, detail: `hand1=${h1} hand2=${h2} dealer=${dl}` })))
  check('D1 刷新后双组玩家 Jack + 庄家 Jack 圣剑全部恢复（互不覆盖）', d1.ok, d1.detail)
  await sleep(1600)
  await page.screenshot({ path: OUT + 'v025-practice-restore-both-jack.png' })

  // ---- 场景 D2：纵深防御（快照异常携带 JACK 标记但未明牌 → 客户端仍不渲染） ----
  // 附带一个无害事件让事件泵运行并对齐权威快照（store 只消费 newEvents，产品语义）
  stateResponse = buildView({
    gameId: GAME_ID,
    eventCursor: 19,
    newEvents: [{ type: 'DeckReshuffled' }],
    dealer: { ...revealedDealer, cards: [hiddenCard, hiddenCard], fullPoints: null, holeRevealed: false },
    hands: [
      handView('hand-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-2', [upCard('HEARTS', 'ACE'), upCard('HEARTS', 'KING')],
        { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
    ],
    balance: 5800,
  })
  const d2 = await waitFor('庄家圣剑按纵深防御撤下', async () => {
    const dl = await dealerSwordCount(page)
    return dl === 0 ? { ok: true } : { ok: false, detail: `count=${dl}` }
  })
  check('D2 快照异常携带 JACK 但未明牌 → 玩家端不渲染庄家圣剑（纵深防御）', d2.ok, d2.detail)

  await browser.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  console.error('探针异常:', e)
  process.exit(1)
})
