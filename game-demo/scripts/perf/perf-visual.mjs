/**
 * 视觉回归截图（确定性 mock 状态，不改产品代码）：
 * 通过 route mock 构造固定牌型/倍率/状态/特效场景，动画经 getAnimations()
 * 定相（有限动画 seek 到末帧、无限动画 seek 到 0% 帧）保证跨运行像素可对比。
 * 用法：node scripts/perf/perf-visual.mjs <label> [appUrl]
 * 输出：scripts/perf/shots/<label>/*.png
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, firefox } from './harness.mjs'

const require2 = createRequire(import.meta.url)
void require2

const LABEL = process.argv[2] ?? 'visual-baseline'
const APP = process.argv[3] ?? 'http://localhost:4173'
const BROWSER = process.argv[4] ?? 'chromium'
const OUT = fileURLToPath(new URL(`./shots/${LABEL}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const hiddenCard = { suit: null, rank: null, faceUp: false }
const up = (suit, rank) => ({ suit, rank, faceUp: true })

function handView(id, cards, extra = {}) {
  return { id, cards, visiblePoints: 0, multiplier: 1, status: 'PLAYING', busted: false, settled: false, result: null, ...extra }
}

function buildView(opts) {
  return {
    gameId: 'g-vis',
    phase: 'OPERATION',
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 14, withJokers: true },
    viewerPlayerId: 'player-1',
    dealer: opts.dealer,
    player: { id: 'player-1', name: '视觉探针', balance: opts.balance ?? 5000, hands: opts.hands },
    countdown: opts.phase === 'OPERATION'
      ? { deadlineEpochMs: 2000000000000, remainingMs: 2000000000000, durationMs: 2000000000000, timedOut: false }
      : null,
    eventCursor: opts.eventCursor,
    deckRemaining: opts.deckRemaining ?? 44,
    tablePlayers: undefined,
    humanDealerId: null,
    compareCandidates: [],
    newEvents: opts.newEvents ?? [],
  }
}

const hiddenDealer = () => ({
  handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
  multiplier: 1, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
})

let stateResponse = null

async function setupPractice(page) {
  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'vis-token', uid: 'u-vis', nickname: '视觉探针', balance: 5000 }),
  }))
  await page.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/game/start', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(stateResponse) }))
  await page.route('**/api/game/state*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(stateResponse) }))
  await page.route('**/api/game/restart*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(stateResponse) }))
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill('视觉探针')
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await page.goto(APP + '/practice', { waitUntil: 'networkidle' })
}

/** 等待回放排空并等有限动画播完（先观测 busy=true 再等 false，避免与开局竞态）。 */
async function settle(page, ms = 2500) {
  await page.waitForFunction(() => window.__fd.getState().busy === true, null, { timeout: 5000 })
  await page.waitForFunction(() => window.__fd.getState().busy === false, null, { timeout: 40000 })
  await sleep(ms)
}

/** 动画定相：有限动画 seek 到末帧、无限动画 seek 到 0% 帧 → 截图跨运行确定。 */
async function freezeAndShoot(page, name) {
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      try {
        a.pause()
        const timing = a.effect?.getTiming?.() ?? {}
        if (timing.iterations === Infinity) {
          a.currentTime = 0
        } else {
          const et = a.effect?.getComputedTiming?.().endTime
          if (et !== undefined && et !== null) a.currentTime = +et * 1
        }
      } catch { /* 个别动画不可 seek 时保留原状 */ }
    }
  })
  await sleep(150)
  await page.screenshot({ path: `${OUT}${name}.png` })
  console.log(`[shot] ${name}.png`)
}

async function pushState(page, view, waitMs) {
  stateResponse = view
  // 等下一次 900ms 轮询把新快照带回（eventCursor 推进 = 权威状态已应用）
  await page.waitForFunction(
    (c) => window.__fd.getState().view?.eventCursor === c,
    view.eventCursor,
    { timeout: 10000 },
  )
  await settle(page, waitMs ?? 2500)
}

async function run() {
  const browser = BROWSER === 'firefox' ? await firefox.launch() : await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))

  await setupPractice(page)

  // ---- V1 开局面板 ----
  stateResponse = null
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.start-panel', { timeout: 10000 })
  await sleep(800)
  await freezeAndShoot(page, 'V1-start-overlay')

  // ---- V2 开局后 4 手 + 混合倍率（tier1/2/3） ----
  stateResponse = buildView({
    eventCursor: 10,
    newEvents: [
      { type: 'GameStarted', gameId: 'g-vis', handCount: 4, baseBet: 100, operationSeconds: 120, operationDeadlineMs: 2000000000000 },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 0, card: { suit: 'SPADES', rank: 'TWO' } },
      { type: 'CardDealt', handId: 'hand-2', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-2', cardIndex: 0, card: { suit: 'CLUBS', rank: 'THREE' } },
      { type: 'CardDealt', handId: 'hand-3', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-3', cardIndex: 0, card: { suit: 'HEARTS', rank: 'FOUR' } },
      { type: 'CardDealt', handId: 'hand-4', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-4', cardIndex: 0, card: { suit: 'DIAMONDS', rank: 'SIX' } },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 1, card: { suit: 'SPADES', rank: 'SEVEN' } },
      { type: 'CardDealt', handId: 'hand-2', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-2', cardIndex: 1, card: { suit: 'CLUBS', rank: 'EIGHT' } },
      { type: 'CardDealt', handId: 'hand-3', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-3', cardIndex: 1, card: { suit: 'HEARTS', rank: 'NINE' } },
      { type: 'CardDealt', handId: 'hand-4', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-4', cardIndex: 1, card: { suit: 'DIAMONDS', rank: 'TEN' } },
    ],
    dealer: hiddenDealer(),
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9 }),
      handView('hand-2', [up('CLUBS', 'THREE'), up('CLUBS', 'EIGHT')], { visiblePoints: 11 }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE')], { visiblePoints: 13 }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16 }),
    ],
  })
  await page.locator('.hand-count-picker .count-chip', { hasText: '4' }).first().click()
  await page.locator('.btn-start').click()
  stateResponse = { ...stateResponse, newEvents: [] }
  await settle(page, 3500)
  await freezeAndShoot(page, 'V2-dealt-4h')

  // ---- V3 混合倍率：tier1(×2) / tier2(×4) / tier3(×8, 4 张) / 普通 ----
  await pushState(page, buildView({
    eventCursor: 24,
    newEvents: [
      { type: 'CardDealt', handId: 'hand-3', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-3', cardIndex: 2, card: { suit: 'HEARTS', rank: 'TWO' } },
      { type: 'MultiplierChanged', handId: 'hand-1', oldValue: 1, newValue: 2, reason: 'HIT' },
      { type: 'MultiplierChanged', handId: 'hand-2', oldValue: 1, newValue: 4, reason: 'HIT' },
      { type: 'MultiplierChanged', handId: 'hand-3', oldValue: 1, newValue: 8, reason: 'HIT' },
    ],
    dealer: hiddenDealer(),
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9, multiplier: 2 }),
      handView('hand-2', [up('CLUBS', 'THREE'), up('CLUBS', 'EIGHT')], { visiblePoints: 11, multiplier: 4 }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE'), up('HEARTS', 'TWO')], { visiblePoints: 15, multiplier: 8 }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16 }),
    ],
  }))
  await freezeAndShoot(page, 'V3-pressure-mix-sel1')

  // 选中 tier3 手牌 → 全局环境 ambient 3
  await page.locator('.hand-panel').nth(2).click()
  await sleep(1200)
  await freezeAndShoot(page, 'V4-pressure-mix-sel3')

  // ---- V5 五小龙（tier5 ×12，5 张） ----
  await pushState(page, buildView({
    eventCursor: 30,
    newEvents: [
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 2, card: { suit: 'SPADES', rank: 'THREE' } },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 3, card: { suit: 'SPADES', rank: 'FOUR' } },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 4, card: { suit: 'SPADES', rank: 'FIVE' } },
      { type: 'FiveDragonFormed', handId: 'hand-1', multiplier: 12, points: 21 },
    ],
    dealer: hiddenDealer(),
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN'), up('SPADES', 'THREE'), up('SPADES', 'FOUR'), up('SPADES', 'FIVE')],
        { visiblePoints: 21, multiplier: 12, status: 'FIVE_DRAGON' }),
      handView('hand-2', [up('CLUBS', 'THREE'), up('CLUBS', 'EIGHT')], { visiblePoints: 11 }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE')], { visiblePoints: 13 }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16 }),
    ],
  },), 2000)
  await freezeAndShoot(page, 'V5-five-dragon')

  // ---- V6 玩家 Jack（圣剑常驻） ----
  const jackResult = { outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, earlyComparison: false, note: 'Jack 固定收益' }
  await pushState(page, buildView({
    eventCursor: 33,
    newEvents: [
      { type: 'JackFormed', handId: 'hand-2', bonus: 400 },
      { type: 'HandSettled', handId: 'hand-2', outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, dealerDelta: -400, earlyComparison: false, note: 'Jack 固定收益' },
      { type: 'BalanceChanged', playerId: 'player-1', oldBalance: 5000, newBalance: 5400, delta: 400, reason: 'JACK_WIN' },
    ],
    dealer: hiddenDealer(),
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9 }),
      handView('hand-2', [up('CLUBS', 'ACE'), up('CLUBS', 'KING')], { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE')], { visiblePoints: 13 }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16 }),
    ],
    balance: 5400,
  }), 2200)
  await freezeAndShoot(page, 'V6-jack-sword')

  // ---- V7 结算混合（WIN/LOSE/PUSH + 印章 + PhaseChanged → SETTLED） ----
  const winR = { outcome: 'WIN', playerMultiplier: 2, dealerMultiplier: 1, amount: 200, playerDelta: 200, earlyComparison: false, note: '点数胜出' }
  const loseR = { outcome: 'LOSE', playerMultiplier: 4, dealerMultiplier: 2, amount: 800, playerDelta: -800, earlyComparison: false, note: '庄家点数更大' }
  const pushR = { outcome: 'PUSH', playerMultiplier: 1, dealerMultiplier: 1, amount: 0, playerDelta: 0, earlyComparison: true, note: '平局退款' }
  await pushState(page, buildView({
    phase: 'SETTLED',
    eventCursor: 40,
    newEvents: [
      { type: 'HandSettled', handId: 'hand-1', outcome: 'WIN', playerMultiplier: 2, dealerMultiplier: 1, amount: 200, playerDelta: 200, dealerDelta: -200, earlyComparison: false, note: '点数胜出' },
      { type: 'HandSettled', handId: 'hand-3', outcome: 'LOSE', playerMultiplier: 4, dealerMultiplier: 2, amount: 800, playerDelta: -800, dealerDelta: 800, earlyComparison: false, note: '庄家点数更大' },
      { type: 'HandSettled', handId: 'hand-4', outcome: 'PUSH', playerMultiplier: 1, dealerMultiplier: 1, amount: 0, playerDelta: 0, dealerDelta: 0, earlyComparison: true, note: '平局退款' },
      { type: 'BalanceChanged', playerId: 'player-1', oldBalance: 5400, newBalance: 4800, delta: -600, reason: 'SETTLE' },
      { type: 'PhaseChanged', oldPhase: 'OPERATION', newPhase: 'SETTLED' },
    ],
    dealer: hiddenDealer(),
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9, settled: true, result: winR }),
      handView('hand-2', [up('CLUBS', 'ACE'), up('CLUBS', 'KING')], { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE')], { visiblePoints: 13, multiplier: 4, settled: true, result: loseR }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16, settled: true, result: pushR }),
    ],
    balance: 4800,
  }), 2200)
  await freezeAndShoot(page, 'V7-settled-mix')

  // ---- V8 庄家爆牌（明牌 + dealerbust 特效余波） ----
  await pushState(page, buildView({
    eventCursor: 45,
    newEvents: [
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 0, card: { suit: 'HEARTS', rank: 'KING' } },
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 1, card: { suit: 'DIAMONDS', rank: 'QUEEN' } },
      { type: 'DealerHoleRevealed', total: 22 },
      { type: 'DealerDrew', card: { suit: 'HEARTS', rank: 'TEN' }, total: 22 },
      { type: 'DealerBusted', total: 22 },
    ],
    dealer: {
      handId: 'dealer', cards: [up('HEARTS', 'KING'), up('DIAMONDS', 'QUEEN'), up('HEARTS', 'TEN')],
      faceUpPoints: 22, fullPoints: 22, multiplier: 1, roundDelta: -800, cardCount: 3, holeRevealed: true, status: 'BUST', accountBalance: null,
    },
    hands: [
      handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9, settled: true, result: winR }),
      handView('hand-2', [up('CLUBS', 'ACE'), up('CLUBS', 'KING')], { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
      handView('hand-3', [up('HEARTS', 'FOUR'), up('HEARTS', 'NINE')], { visiblePoints: 13, multiplier: 4, settled: true, result: loseR }),
      handView('hand-4', [up('DIAMONDS', 'SIX'), up('DIAMONDS', 'TEN')], { visiblePoints: 16, settled: true, result: pushR }),
    ],
    balance: 4800,
  }), 2500)
  // 等 dealerbust 粒子完全消散（1.5s 生命周期 + 余量）
  await sleep(2500)
  await freezeAndShoot(page, 'V8-dealer-bust')

  // ---- V9 联机对局（WS mock）：对手手牌 + 自己手牌 + 倍率压迫 ----
  const oppHand1 = handView('hand-u-opp-1', [up('HEARTS', 'FIVE'), up('HEARTS', 'SIX'), up('HEARTS', 'SEVEN')], { visiblePoints: 18 })
  const oppHand2 = handView('hand-u-opp-2', [up('DIAMONDS', 'KING'), up('DIAMONDS', 'NINE')], { visiblePoints: 19, settled: true, result: { outcome: 'LOSE', playerMultiplier: 1, dealerMultiplier: 2, amount: 200, playerDelta: -200, earlyComparison: false, note: '庄家胜' } })
  const myHand1 = handView('hand-1', [up('SPADES', 'TWO'), up('SPADES', 'SEVEN')], { visiblePoints: 9, multiplier: 4 })
  const myHand2 = handView('hand-2', [up('CLUBS', 'QUEEN'), up('CLUBS', 'EIGHT')], { visiblePoints: 18 })
  const onlineGameView = {
    gameId: 'g-vis-online',
    phase: 'OPERATION',
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
    viewerPlayerId: 'u-vis',
    dealer: hiddenDealer(),
    player: { id: 'u-vis', name: '视觉探针', balance: 4800, hands: [myHand1, myHand2] },
    countdown: { deadlineEpochMs: 2000000000000, remainingMs: 2000000000000, durationMs: 2000000000000, timedOut: false },
    eventCursor: 5,
    deckRemaining: 38,
    tablePlayers: [
      { id: 'u-vis', name: '视觉探针', balance: 4800, hands: [myHand1, myHand2] },
      { id: 'u-opp', name: '对手玩家', balance: null, hands: [oppHand1, oppHand2] },
    ],
    humanDealerId: null,
    compareCandidates: [],
    newEvents: [],
  }
  const onlineRoomView = {
    roomId: 'VIS01', status: 'PLAYING', hostUid: 'u-vis', allowHumanDealer: false,
    baseBet: 100, operationSeconds: 60, round: 1, humanDealerUid: null,
    seats: [
      { uid: 'u-vis', nickname: '视觉探针', role: 'PLAYER', handCount: 2, online: true, balance: 4800, deadlineRemainingMs: null },
      { uid: 'u-opp', nickname: '对手玩家', role: 'PLAYER', handCount: 2, online: true, balance: 4200, deadlineRemainingMs: null },
    ],
  }
  // 联机状态由 WS 驱动：重注册 HTTP mock（补大厅接口）+ 可推送的 WS mock，刷新后由 bootstrap 连接
  let wsPush = () => {}
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'vis-token', uid: 'u-vis', nickname: '视觉探针', balance: 4800 }),
  }))
  await page.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/records*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ uid: 'u-vis', nickname: '视觉探针', balance: 4800, records: [] }) }))
  await page.route('**/api/leaderboard*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ top: [{ uid: 'u-vis', nickname: '视觉探针', balance: 4800 }] }) }))
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    wsPush = (env) => ws.send(JSON.stringify(env))
    ws.onMessage(() => {})
  })
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)
  wsPush({ type: 'welcome', data: { uid: 'u-vis', nickname: '视觉探针', balance: 4800 } })
  wsPush({ type: 'room.view', data: onlineRoomView })
  await sleep(600)
  wsPush({ type: 'game.view', data: onlineGameView })
  await page.waitForSelector('.own-hand', { timeout: 10000 })
  await sleep(1500)
  await freezeAndShoot(page, 'V9-online-player-view')

  // ---- V10 人类庄视角（对手结算印章按庄家视角翻转） ----
  const dealerViewGame = {
    ...onlineGameView,
    gameId: 'g-vis-dealer',
    viewerPlayerId: 'u-vis',
    humanDealerId: 'u-vis',
    player: null,
    compareCandidates: [],
    dealer: {
      handId: 'dealer', cards: [up('SPADES', 'KING'), up('SPADES', 'NINE')], faceUpPoints: 19, fullPoints: 19,
      multiplier: 2, roundDelta: 200, cardCount: 2, holeRevealed: true, status: 'STAND', accountBalance: 9800,
    },
    tablePlayers: [
      { id: 'u-vis', name: '视觉探针', balance: null, hands: [] },
      { id: 'u-opp', name: '对手玩家', balance: null, hands: [
        handView('hand-u-opp-1', [up('HEARTS', 'FIVE'), up('HEARTS', 'SIX'), up('HEARTS', 'SEVEN')], { visiblePoints: 18, settled: true, result: { outcome: 'WIN', playerMultiplier: 2, dealerMultiplier: 2, amount: 400, playerDelta: 400, earlyComparison: false, note: '点数胜出' } }),
        handView('hand-u-opp-2', [up('DIAMONDS', 'KING'), up('DIAMONDS', 'NINE')], { visiblePoints: 19, settled: true, result: { outcome: 'LOSE', playerMultiplier: 1, dealerMultiplier: 2, amount: 200, playerDelta: -200, earlyComparison: false, note: '庄家胜' } }),
      ] },
    ],
  }
  wsPush({ type: 'game.view', data: dealerViewGame })
  await sleep(1200)
  await freezeAndShoot(page, 'V10-online-dealer-view')

  console.log(errors.length ? `页面错误: ${errors.join(' | ')}` : '页面错误: 无')
  await browser.close()
  if (errors.length) process.exitCode = 2
}

run().catch((e) => { console.error('FAIL:', e); process.exit(1) })
