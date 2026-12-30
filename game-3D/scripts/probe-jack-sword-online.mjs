/**
 * Jack 圣剑联机探针（v0.2.5）：routeWebSocket 模拟服务端推送（不改产品代码），
 * 驱动真实的 OnlineGameScreen 渲染管线验证联机专属路径：
 *   O1  他人玩家 Jack（发牌即公开结算）：OppCard 各手牌独立圣剑、互不覆盖；
 *   O2  庄家暗牌阶段（系统庄、快照无 JACK 标记）：玩家端庄家区无圣剑；
 *   O3  庄家正式明牌（DealerBlackjack 推送）：玩家端圣剑显现 + is-jack 银框；
 *   O4  重复 game.view（同游标）：圣剑不重建、入场动画不重播；
 *   O5  人类庄视角：自己暗牌阶段即可见圣剑（可见性矩阵第 1 行的庄家侧）。
 * 运行：先起 vite，node scripts/probe-jack-sword-online.mjs [appUrl]（无需后端）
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

async function waitFor(desc, fn, timeout = 10000) {
  const deadline = Date.now() + timeout
  let last = null
  while (Date.now() < deadline) {
    last = await fn()
    if (last && last.ok) return last
    await sleep(250)
  }
  return { ok: false, detail: `timeout: ${desc}${last ? ` — ${last.detail}` : ''}` }
}

const upCard = (suit, rank) => ({ suit, rank, faceUp: true })
const hiddenCard = { suit: null, rank: null, faceUp: false }
const jackResult = {
  outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1,
  amount: 400, playerDelta: 400, earlyComparison: false, note: 'Jack 固定收益',
}

function handView(id, cards, extra = {}) {
  return { id, cards, visiblePoints: 0, multiplier: 1, status: 'PLAYING', busted: false, settled: false, result: null, ...extra }
}

function gameView({ viewerId, dealer, oppHands, myHands, newEvents, eventCursor, humanDealerId = null, balance = 4000 }) {
  const players = [
    { id: 'u-me', name: '我', balance: viewerId === 'u-me' ? balance : null, hands: myHands },
    { id: 'u-opp', name: '对手', balance: null, hands: oppHands },
  ]
  return {
    gameId: 'g-online-probe',
    phase: 'OPERATION',
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
    viewerPlayerId: viewerId,
    dealer,
    player: players.find((p) => p.id === viewerId) ?? null,
    countdown: viewerId === 'u-me'
      ? { deadlineEpochMs: Date.now() + 60000, remainingMs: 60000, durationMs: 60000, timedOut: false }
      : null,
    eventCursor,
    deckRemaining: 40,
    tablePlayers: players,
    humanDealerId,
    compareCandidates: [],
    newEvents,
  }
}

const hiddenDealer = () => ({
  handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
  multiplier: 1, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
})

const roomView = {
  roomId: 'R-JACK', status: 'PLAYING', hostUid: 'u-me', allowHumanDealer: true,
  baseBet: 100, operationSeconds: 60, round: 1, humanDealerId: null,
  seats: [
    { uid: 'u-me', nickname: '我', role: 'PLAYER', handCount: 1, online: true, balance: 4000, deadlineRemainingMs: null },
    { uid: 'u-opp', nickname: '对手', role: 'PLAYER', handCount: 2, online: true, balance: 4200, deadlineRemainingMs: null },
  ],
}

/** 单个页面：mock HTTP 登录 + WS 推送会话。 */
async function setupPage(browser, uid, nickname) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: `tok-${uid}`, uid, nickname, balance: 4000 }),
  }))
  let push = () => {}
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    push = (env) => ws.send(JSON.stringify(env))
    ws.onMessage(() => { /* 客户端消息忽略：探针只模拟服务端推送 */ })
  })
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill(nickname)
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  push({ type: 'welcome', data: { uid, nickname, balance: 4000 } })
  return { page, push }
}

async function run() {
  const browser = await chromium.launch()

  // =========================================================
  // 玩家视角页（u-me）：对手双 Jack + 庄家暗牌 → 揭牌
  // =========================================================
  const me = await setupPage(browser, 'u-me', '圣剑联机探针')
  const { page, push } = me

  const oppJackHands = [
    handView('hand-u-opp-1', [upCard('SPADES', 'ACE'), upCard('CLUBS', 'KING')],
      { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
    handView('hand-u-opp-2', [upCard('HEARTS', 'ACE'), upCard('DIAMONDS', 'KING')],
      { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
  ]
  const myNormalHand = [handView('hand-u-me-1', [upCard('CLUBS', 'TWO'), upCard('SPADES', 'SEVEN')], { visiblePoints: 9 })]

  const firstView = gameView({
    viewerId: 'u-me',
    dealer: hiddenDealer(),
    oppHands: oppJackHands,
    myHands: myNormalHand,
    newEvents: [],
    eventCursor: 12,
  })
  push({ type: 'room.view', data: roomView })
  push({ type: 'game.view', data: firstView })
  await page.waitForURL('**/game', { timeout: 8000 })
  await page.waitForSelector('.opp-hand', { timeout: 10000 })

  console.log('O. 联机：他人 Jack / 暗牌阶段 / 揭牌 / 重复消息 / 人类庄视角')
  const o1 = await waitFor('对手双 Jack 圣剑出现', async () => {
    const n = await page.locator('.opp-hand .jack-sword').count()
    return n === 2 ? { ok: true } : { ok: false, detail: `count=${n}` }
  })
  check('O1 对手两组 Jack 手牌各有独立圣剑（互不覆盖）', o1.ok, o1.detail)
  const o1b = await page.locator('.own-hand .jack-sword').count()
  check('O1b 自己普通手牌无圣剑（不串组）', o1b === 0, `count=${o1b}`)
  const o2 = await page.locator('.dealer-zone .jack-sword').count()
  check('O2 庄家暗牌阶段玩家端无圣剑（快照无 JACK 标记）', o2 === 0, `count=${o2}`)
  await sleep(600)
  await page.screenshot({ path: OUT + 'v025-online-opp-jack-hole-phase.png' })

  // ---- 庄家正式明牌（公开事件推送） ----
  const revealedDealer = {
    handId: 'dealer', cards: [upCard('DIAMONDS', 'ACE'), upCard('SPADES', 'KING')],
    faceUpPoints: 21, fullPoints: 21, multiplier: 1, roundDelta: 0,
    cardCount: 2, holeRevealed: true, status: 'JACK', accountBalance: null,
  }
  const revealView = gameView({
    viewerId: 'u-me',
    dealer: revealedDealer,
    oppHands: oppJackHands,
    myHands: myNormalHand,
    newEvents: [
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 0, card: { suit: 'DIAMONDS', rank: 'ACE' } },
      { type: 'CardRevealed', handId: 'dealer', cardIndex: 1, card: { suit: 'SPADES', rank: 'KING' } },
      { type: 'DealerHoleRevealed', total: 21 },
      { type: 'DealerBlackjack', total: 21 },
    ],
    eventCursor: 16,
  })
  push({ type: 'game.view', data: revealView })
  const o3 = await waitFor('庄家区圣剑出现', async () => {
    const n = await page.locator('.dealer-zone .jack-sword').count()
    const cls = await page.evaluate(() => document.querySelector('.dealer-zone')?.classList.contains('is-jack') ?? null)
    return n === 1 && cls === true ? { ok: true } : { ok: false, detail: `count=${n} is-jack=${cls}` }
  })
  check('O3 正式明牌后玩家端庄家区圣剑 + is-jack 银框', o3.ok, o3.detail)
  await sleep(1600) // 等入场动画播完
  const arrival = await page.evaluate(() => {
    const img = document.querySelector('.dealer-zone .jack-sword-img')
    if (!img) return { present: false }
    const a = img.getAnimations().find((x) => x.animationName === 'sword-arrival')
    return { present: true, arrival: a ? a.playState : 'missing', count: document.querySelectorAll('.dealer-zone .jack-sword-img').length }
  })
  check('O3b 入场动画完整播放后常驻', arrival.present && arrival.arrival === 'finished' && arrival.count === 1, JSON.stringify(arrival))
  await page.screenshot({ path: OUT + 'v025-online-dealer-jack-revealed.png' })

  // ---- 重复 game.view（同游标）→ 不重播 ----
  push({ type: 'game.view', data: revealView })
  await sleep(2000)
  const o4 = await page.evaluate(() => {
    const img = document.querySelector('.dealer-zone .jack-sword-img')
    if (!img) return { present: false }
    const a = img.getAnimations().find((x) => x.animationName === 'sword-arrival')
    return { present: true, arrival: a ? a.playState : 'missing', count: document.querySelectorAll('.dealer-zone .jack-sword-img').length }
  })
  check('O4 重复快照后圣剑不重建、入场动画不重播', o4.present && o4.count === 1 && o4.arrival === 'finished', JSON.stringify(o4))

  // 玩家页保留到场景 E（新局回放）结束后再关闭

  // =========================================================
  // 人类庄视角页（u-dealer）：暗牌阶段即可见自己的圣剑
  // =========================================================
  const house = await setupPage(browser, 'u-dealer', '庄家探针')
  const { page: dpage, push: dpush } = house
  dpush({ type: 'welcome', data: { uid: 'u-dealer', nickname: '庄家探针', balance: 9000 } })
  dpush({
    type: 'room.view',
    data: {
      ...roomView,
      hostUid: 'u-dealer',
      humanDealerId: 'u-dealer',
      seats: [
        ...roomView.seats,
        { uid: 'u-dealer', nickname: '庄家探针', role: 'DEALER', handCount: 0, online: true, balance: 9000, deadlineRemainingMs: null },
      ],
    },
  })
  dpush({
    type: 'game.view',
    data: gameView({
      viewerId: 'u-dealer',
      humanDealerId: 'u-dealer',
      // 人类庄可随时查看自己的暗牌：牌面 faceUp、fullPoints 已知，但 holeRevealed 仍为 false（未公开）
      dealer: { ...hiddenDealer(), cards: [upCard('HEARTS', 'ACE'), upCard('HEARTS', 'KING')], faceUpPoints: 21, fullPoints: 21, status: 'JACK', accountBalance: 9000 },
      oppHands: oppJackHands,
      myHands: [],
      newEvents: [],
      eventCursor: 12,
    }),
  })
  await dpage.waitForURL('**/game', { timeout: 8000 })
  await dpage.waitForSelector('.opp-hand', { timeout: 10000 })
  const o5 = await waitFor('人类庄暗牌阶段圣剑可见', async () => {
    const n = await dpage.locator('.dealer-zone .jack-sword').count()
    return n === 1 ? { ok: true } : { ok: false, detail: `count=${n}` }
  })
  check('O5 人类庄视角：自己暗牌阶段即可见圣剑（庄家侧可见性）', o5.ok, o5.detail)
  const o5b = await dpage.evaluate(() => document.querySelectorAll('.opp-hand .jack-sword').length)
  check('O5b 人类庄同时看到对手 Jack 圣剑（玩家 Jack 判定后双方可见）', o5b === 2, `count=${o5b}`)

  // ---- 场景 G：庄家页面对手手牌的结算印章（文案按庄家视角翻转） ----
  const g1 = await waitFor('庄家页对手印章出现', async () => {
    const st = await dpage.evaluate(() => {
      const stamps = [...document.querySelectorAll('.opp-hand .result-stamp')]
      return { count: stamps.length, texts: stamps.map((s) => s.textContent) }
    })
    return st.count === 2 && st.texts.every((t) => t === '负')
      ? { ok: true, detail: JSON.stringify(st) } : { ok: false, detail: JSON.stringify(st) }
  })
  check('G1 庄家页对手手牌盖章且文案翻转为 "负"（玩家 Jack 胜 = 庄家负）', g1.ok, g1.detail)
  await sleep(400)
  await dpage.screenshot({ path: OUT + 'v025-online-human-dealer-hole-jack.png' })

  await dpage.close()

  // =========================================================
  // 场景 F：玩家页首接开局（cur.game 为 null，真实开局流）→ 逐张发牌回放
  // =========================================================
  console.log('F. 玩家页首接开局回放（真实开局流：WAITING 清空后 game 为 null）')
  const fresh = await setupPage(browser, 'u-fresh', '首接探针')
  const { page: fpage, push: fpush } = fresh
  fpush({ type: 'welcome', data: { uid: 'u-fresh', nickname: '首接探针', balance: 4000 } })
  fpush({
    type: 'room.view',
    data: {
      ...roomView,
      hostUid: 'u-fresh',
      humanDealerId: null,
      seats: [
        { uid: 'u-fresh', nickname: '首接探针', role: 'PLAYER', handCount: 1, online: true, balance: 4000, deadlineRemainingMs: null },
      ],
    },
  })
  const startEvents = [
    { type: 'GameStarted', gameId: 'g-fresh-round', handCount: 1, baseBet: 100, operationSeconds: 60, operationDeadlineMs: Date.now() + 60000 },
    { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
    { type: 'CardDealt', handId: 'hand-u-fresh-1', ownerId: 'u-fresh', card: { suit: 'CLUBS', rank: 'ACE' }, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-fresh-1', cardIndex: 0, card: { suit: 'CLUBS', rank: 'ACE' } },
    { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
    { type: 'CardDealt', handId: 'hand-u-fresh-1', ownerId: 'u-fresh', card: { suit: 'CLUBS', rank: 'SEVEN' }, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-fresh-1', cardIndex: 1, card: { suit: 'CLUBS', rank: 'SEVEN' } },
  ]
  const freshView = {
    gameId: 'g-fresh-round',
    phase: 'OPERATION',
    baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
    viewerPlayerId: 'u-fresh',
    dealer: hiddenDealer(),
    player: {
      id: 'u-fresh', name: '首接探针', balance: 4000,
      hands: [handView('hand-u-fresh-1', [upCard('CLUBS', 'ACE'), upCard('CLUBS', 'SEVEN')], { visiblePoints: 18 })],
    },
    countdown: { deadlineEpochMs: Date.now() + 60000, remainingMs: 60000, durationMs: 60000, timedOut: false },
    eventCursor: 7,
    deckRemaining: 44,
    tablePlayers: [{
      id: 'u-fresh', name: '首接探针', balance: null,
      hands: [handView('hand-u-fresh-1', [upCard('CLUBS', 'ACE'), upCard('CLUBS', 'SEVEN')], { visiblePoints: 18 })],
    }],
    humanDealerId: null,
    compareCandidates: [],
    newEvents: startEvents,
  }
  fpush({ type: 'game.view', data: freshView })
  await fpage.waitForURL('**/game', { timeout: 8000 })

  // 回放进行中：提示发牌中、手牌未发满（F 场景事件少，回放仅约 1.4s，测量点提前）
  await sleep(400)
  const f1 = await fpage.evaluate(() => {
    const prompt = document.querySelector('.prompt-line')
    return {
      prompt: prompt?.textContent ?? '',
      ownCards: document.querySelectorAll('.own-hand .card-wrap').length,
    }
  })
  check('F1 首接开局回放进行中：提示发牌中 + 手牌未发满',
    f1.prompt.includes('发牌') && f1.ownCards < 2, JSON.stringify(f1))
  // 排空后对齐
  const f2 = await waitFor('首接回放排空', async () => {
    const st = await fpage.evaluate(() => ({
      ownCards: document.querySelectorAll('.own-hand .card-wrap').length,
      prompt: document.querySelector('.prompt-line')?.textContent ?? '',
    }))
    return st.ownCards === 2 && !st.prompt.includes('发牌')
      ? { ok: true, detail: JSON.stringify(st) } : { ok: false, detail: JSON.stringify(st) }
  }, 20000)
  check('F2 首接回放排空对齐：手牌发满 + 提示恢复', f2.ok, f2.detail)
  await fpage.close()

  // =========================================================
  // 场景 E：新局（gameId 变化）→ 开局发牌逐张回放 + 结算印章
  // =========================================================
  console.log('E. 新局开局回放（逐张发牌）+ 结算印章')
  const dealEvents = [
    { type: 'GameStarted', gameId: 'g-online-round2', handCount: 1, baseBet: 100, operationSeconds: 60, operationDeadlineMs: Date.now() + 60000 },
    { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
    { type: 'CardDealt', handId: 'hand-u-me-1', ownerId: 'u-me', card: { suit: 'SPADES', rank: 'ACE' }, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-me-1', cardIndex: 0, card: { suit: 'SPADES', rank: 'ACE' } },
    { type: 'CardDealt', handId: 'hand-u-opp-1', ownerId: 'u-opp', card: null, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-opp-1', cardIndex: 0, card: null },
    { type: 'CardDealt', handId: 'hand-u-opp-2', ownerId: 'u-opp', card: null, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-opp-2', cardIndex: 0, card: null },
    { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
    { type: 'CardDealt', handId: 'hand-u-me-1', ownerId: 'u-me', card: { suit: 'SPADES', rank: 'KING' }, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-me-1', cardIndex: 1, card: { suit: 'SPADES', rank: 'KING' } },
    { type: 'CardDealt', handId: 'hand-u-opp-1', ownerId: 'u-opp', card: null, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-opp-1', cardIndex: 1, card: null },
    { type: 'CardDealt', handId: 'hand-u-opp-2', ownerId: 'u-opp', card: null, faceUp: false },
    { type: 'CardRevealed', handId: 'hand-u-opp-2', cardIndex: 1, card: null },
    { type: 'JackFormed', handId: 'hand-u-me-1', bonus: 400 },
    { type: 'JackFormed', handId: 'hand-u-opp-1', bonus: 400 },
    { type: 'JackFormed', handId: 'hand-u-opp-2', bonus: 400 },
    { type: 'HandSettled', handId: 'hand-u-me-1', outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, dealerDelta: -400, earlyComparison: false, note: 'Jack 固定收益' },
    { type: 'HandSettled', handId: 'hand-u-opp-1', outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, dealerDelta: -400, earlyComparison: false, note: 'Jack 固定收益' },
    { type: 'HandSettled', handId: 'hand-u-opp-2', outcome: 'JACK_WIN', playerMultiplier: 1, dealerMultiplier: 1, amount: 400, playerDelta: 400, dealerDelta: -400, earlyComparison: false, note: 'Jack 固定收益' },
  ]
  const round2Hands = [
    handView('hand-u-me-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
      { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
  ]
  const round2OppHands = [
    handView('hand-u-opp-1', [upCard('SPADES', 'ACE'), upCard('SPADES', 'KING')],
      { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
    handView('hand-u-opp-2', [upCard('HEARTS', 'ACE'), upCard('HEARTS', 'KING')],
      { visiblePoints: 21, status: 'JACK', settled: true, result: jackResult }),
  ]
  const round2View = gameView({
    viewerId: 'u-me',
    dealer: hiddenDealer(),
    oppHands: round2OppHands,
    myHands: round2Hands,
    newEvents: dealEvents,
    eventCursor: 21,
    balance: 4400,
  })
  round2View.gameId = 'g-online-round2'
  push({ type: 'game.view', data: round2View })

  // 回放进行中：操作禁用 + 提示"发牌中" + 手牌尚未发满
  await sleep(1200)
  const e1 = await page.evaluate(() => {
    const btn = document.querySelector('.own-hand .btn-gold')
    const prompt = document.querySelector('.prompt-line')
    const ownCards = document.querySelectorAll('.own-hand .card-wrap').length
    return {
      hitDisabled: btn ? btn.disabled : null,
      prompt: prompt?.textContent ?? '',
      ownCards,
    }
  })
  check('E1 回放中：HIT 禁用 + 提示发牌中 + 手牌未发满',
    e1.hitDisabled === true && e1.prompt.includes('发牌') && e1.ownCards < 2, JSON.stringify(e1))
  await page.screenshot({ path: OUT + 'v025-online-round2-replaying.png' })

  // 排空后：与权威快照对齐——手牌发满、印章出现且只报 "Jack"（不带金额）、圣剑新局重播
  const e2 = await waitFor('回放排空对齐', async () => {
    const st = await page.evaluate(() => {
      const ownCards = document.querySelectorAll('.own-hand .card-wrap').length
      const stamp = document.querySelector('.own-hand .result-stamp')
      const sword = document.querySelector('.own-hand .jack-sword')
      const prompt = document.querySelector('.prompt-line')
      return {
        ownCards,
        stampText: stamp?.textContent ?? '',
        hasSword: !!sword,
        prompt: prompt?.textContent ?? '',
      }
    })
    return st.ownCards === 2 && st.stampText.includes('Jack') && !st.stampText.includes('400')
      && st.hasSword && !st.prompt.includes('发牌')
      ? { ok: true, detail: JSON.stringify(st) } : { ok: false, detail: JSON.stringify(st) }
  }, 20000)
  check('E2 排空对齐：手牌发满 + 印章只报 "Jack"（无金额）+ 圣剑新局重播 + 回放结束', e2.ok, e2.detail)
  await sleep(600)
  await page.screenshot({ path: OUT + 'v025-online-round2-settled.png' })
  await page.close()
  await browser.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  console.error('探针异常:', e)
  process.exit(1)
})
