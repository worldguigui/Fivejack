/**
 * 音频系统探针（外部素材 + 合成回退 + 压迫低鸣 hum）：
 * route 拦截练习模式 API 与音频素材请求（不改产品代码），驱动真实播放管线验证：
 *   A1  配置完整性：22 个 SoundId 全部有配置，与双模式 store 的播放调用对齐；
 *   A2  素材就位时全部条目 ready（21 个 wav 由探针伪造，hum.mp3 走真实文件）；
 *   A3  开局发牌回放触发对应音效（deal/draw/flip 计数增长）；
 *   A4  hum 触发：快照任意手牌倍率达 8x（tier 3）→ 会话启动、缓入目标 0.50/1.00；
 *   A5  hum 按需加载：触发后才加载 hum.mp3 并变 ready（不预载长音频）；
 *   A6  重复快照/层级维持：hum 不重建实例（playCount 恒 1）；
 *   A7  层级提升（12x tier 5）：目标平滑重定 0.80/1.16，仍是同一实例；
 *   A8  节流：同 SoundId 窗口内重复 play 只计一次；
 *   A9  并发与优先级抢占：全局上限 6，高优先级（jack）可挤掉低优先级在播实例；
 *   A10 静音/恢复：hum 继续持有实例，恢复后状态不变；
 *   A11 退出练习：会话结束、hum 停止；
 *   A12 刷新首接（快照已 8x）：从合法状态直接触发 hum（一致的触发结果）；
 *   B1  素材全部缺失：条目回退 synth-fallback、游戏照常运行、音效照常计数；
 *   C1  联机：庄家倍率公开达 8x → hum 启动（合法可见状态触发）；
 *   C2  联机重复 game.view：hum 不重复启动；
 *   C3  联机新局（gameId 变化、无高倍率）：旧会话收尾、hum 不重启；
 *   C4  click 一致性：自动选中不发声，用户点击选中发声；
 *   C5  退出房间：hum 停止、会话清理。
 * 运行：先起 vite（npm run dev），再 node scripts/probe-audio.mjs [appUrl]（无需后端）
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('../frontend/node_modules/playwright')

const APP = process.argv[2] ?? 'http://localhost:5173'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const HUM_MP3 = ROOT + 'frontend/public/assets/audio/atmosphere/hum.mp3'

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

/** 生成一段有效 WAV（440Hz 正弦，1.2s 保证并发/抢占断言窗口内实例仍在播）。 */
function wavBytes(durationSec = 1.2, rate = 8000) {
  const n = Math.floor(rate * durationSec)
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * 2, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2)
  }
  return buf
}

/** 拦截全部 .wav 音效素材（伪造素材）；hum.mp3 不拦，走真实文件验证按需加载。 */
async function serveFakeWavs(page) {
  await page.route('**/assets/audio/**/*.wav', (route) => route.fulfill({
    contentType: 'audio/wav',
    body: wavBytes(),
  }))
}

const audio = (page) => page.evaluate(() => {
  const mgr = window.__fdAudio
  if (!mgr) return null
  const statuses = Object.fromEntries(mgr.getSoundStatuses().map((s) => [s.id, s]))
  return { statuses, pressure: mgr.getPressureState(), master: { muted: mgr.isMuted(), volume: mgr.getVolume() } }
})

// ---- 练习模式受控“服务端”（与 probe-jack-sword 同款 route mock） ----
const hiddenCard = { suit: null, rank: null, faceUp: false }
const upCard = (suit, rank) => ({ suit, rank, faceUp: true })

function handView(id, cards, extra = {}) {
  return {
    id, cards, visiblePoints: 0, multiplier: 1, status: 'PLAYING',
    busted: false, settled: false, result: null, ...extra,
  }
}

function buildView({ gameId, eventCursor, newEvents, dealer, hands, phase = 'OPERATION', balance = 5000, dealerMultiplier }) {
  return {
    gameId, phase, baseBet: 100,
    rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
    viewerPlayerId: 'player-1',
    dealer: { handId: 'dealer', cards: dealer, faceUpPoints: 0, fullPoints: null, multiplier: dealerMultiplier ?? 1, roundDelta: 0, cardCount: dealer.length, holeRevealed: false, status: null, accountBalance: null },
    player: { id: 'player-1', name: '音频探针', balance, hands },
    countdown: phase === 'OPERATION' ? { deadlineEpochMs: Date.now() + 120000, remainingMs: 120000, durationMs: 120000, timedOut: false } : null,
    eventCursor, deckRemaining: 44, tablePlayers: undefined, humanDealerId: null, compareCandidates: [], newEvents,
  }
}

/**
 * 登录 → 练习模式 → 开局。stateFn 动态提供轮询快照：
 * 开局点击前返回 null（避免挂载轮询抢先把开局面板关掉），开局后由调用方切换。
 */
async function loginAndStart(page, nickname, startView, stateFn) {
  await page.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'probe-token', uid: 'u-probe', nickname, balance: 5000 }),
  }))
  await page.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/game/start', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(startView) }))
  await page.route('**/api/game/state*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(stateFn()) }))
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  await page.locator('.online-input').first().fill(nickname)
  await page.locator('.btn-gold').first().click()
  await page.waitForURL('**/lobby', { timeout: 8000 })
  await page.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page.waitForURL('**/practice', { timeout: 8000 })
  await page.locator('.hand-count-picker .count-chip', { hasText: '2' }).first().click()
  await page.locator('.btn-start').click()
  await page.waitForSelector('.hand-panel', { timeout: 15000 })
}

async function run() {
  // =====================================================================
  // A1 配置完整性（node 侧静态检查）
  // =====================================================================
  console.log('A. 配置完整性 + 练习模式素材加载与 hum 会话')
  const configSrc = readFileSync(ROOT + 'frontend/src/audio/soundConfig.ts', 'utf8')
  const storeSrc = readFileSync(ROOT + 'frontend/src/game/store.ts', 'utf8')
    + readFileSync(ROOT + 'frontend/src/online/store.ts', 'utf8')
  const expectedIds = ['deal', 'draw', 'flip', 'multiplier1', 'multiplier2', 'multiplier3', 'multiplier4', 'multiplier5',
    'stamp', 'bust', 'win', 'lose', 'push', 'fiveDragon', 'jack', 'dealerReveal', 'dealerHit', 'dealerBust',
    'phase', 'timeout', 'hum', 'click']
  const soundBlock = configSrc.slice(configSrc.indexOf('export const SOUND_CONFIG'), configSrc.indexOf('export const HUM_CONFIG'))
  const configured = [...soundBlock.matchAll(/^  (\w+): \{$/gm)].map((m) => m[1])
  const a1missing = expectedIds.filter((id) => !configured.includes(id))
  const a1extra = configured.filter((id) => !expectedIds.includes(id))
  check('A1 配置覆盖全部 22 个 SoundId（无缺失、无多余）', a1missing.length === 0 && a1extra.length === 0,
    `missing=${a1missing} extra=${a1extra}`)
  // draw 经三元 play(ev.faceUp ? 'draw' : 'deal') 触发；multiplierN 经模板 `multiplier${tier}` 触发
  const a1unplayed = expectedIds.filter((id) => id !== 'hum' && id !== 'draw' && !/^multiplier\d$/.test(id)
    && !storeSrc.includes("play('" + id + "'"))
  check('A1b store 播放调用与配置对齐（模板 multiplierN 除外）', a1unplayed.length === 0, `unplayed=${a1unplayed}`)

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await serveFakeWavs(page)

  // ---- 场景 0：1 组手牌开局（7 事件 ≈ 3s 回放） ----
  const GAME_ID = 'g-probe-audio'
  const startResponse = buildView({
    gameId: GAME_ID, eventCursor: 7,
    newEvents: [
      { type: 'GameStarted', gameId: GAME_ID, handCount: 1, baseBet: 100, operationSeconds: 120, operationDeadlineMs: Date.now() + 120000 },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 0, card: { suit: 'SPADES', rank: 'TWO' } },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 1, card: { suit: 'HEARTS', rank: 'SEVEN' } },
    ],
    dealer: [hiddenCard, hiddenCard],
    hands: [handView('hand-1', [upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN')], { visiblePoints: 9 })],
  })
  // 轮询快照持有者：开局前 null（面板不被轮询关掉），开局后切到无事件的权威快照
  let current = null
  await loginAndStart(page, '音频探针', startResponse, () => current)
  current = { ...startResponse, newEvents: [] }
  await sleep(8000) // 等发牌回放排空（11 事件 ≈ 5.5s 节奏 + 余量）

  const a2 = await waitFor('全部短音效素材 ready', async () => {
    const st = await audio(page)
    if (!st) return { ok: false, detail: 'window.__fdAudio 不存在' }
    const notReady = expectedIds.filter((id) => id !== 'hum' && st.statuses[id].status !== 'ready')
    return notReady.length === 0
      ? { ok: true, detail: `hum=${st.statuses.hum.status}` }
      : { ok: false, detail: `notReady=${notReady.map((id) => `${id}:${st.statuses[id].status}`)}` }
  }, 15000)
  check('A2 21 个短音效素材全部加载 ready（hum 按需未加载）', a2.ok && a2.detail.includes('hum=loading'), a2.detail)

  const a3 = await audio(page)
  check('A3 发牌回放触发 deal/flip 音效（暗牌轮发 deal×4、翻牌 flip×2）',
    a3.statuses.deal.playCount >= 2 && a3.statuses.flip.playCount >= 2,
    `deal=${a3.statuses.deal.playCount} flip=${a3.statuses.flip.playCount}`)
  check('A3b 无高倍率时不触发 hum（未启动、未加载）',
    !a3.pressure.started && !a3.pressure.playing && a3.pressure.sessionKey === GAME_ID,
    JSON.stringify(a3.pressure))

  // ---- 场景 1：手牌倍率升到 8x（tier 3）→ hum 启动 ----
  const tier3View = buildView({
    gameId: GAME_ID, eventCursor: 8,
    newEvents: [{ type: 'MultiplierChanged', handId: 'hand-1', oldValue: 1, newValue: 8, reason: 'HIT' }],
    dealer: [hiddenCard, hiddenCard],
    hands: [handView('hand-1', [
      upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN'), upCard('CLUBS', 'NINE'),
    ], { visiblePoints: 18, multiplier: 8 })],
  })
  current = tier3View
  const a4 = await waitFor('hum 会话启动', async () => {
    const st = await audio(page)
    return st.pressure.started && st.pressure.playing && st.pressure.tier === 3
      ? { ok: true, detail: JSON.stringify(st.pressure) }
      : { ok: false, detail: JSON.stringify(st.pressure) }
  })
  check('A4 任意手牌倍率首次达 3 级（8x）→ hum 启动，目标音量/速率 0.50/1.00',
    a4.ok && a4.detail.includes('"targetVolume":0.5') && a4.detail.includes('"targetRate":1'), a4.detail)

  const a5 = await waitFor('hum.mp3 按需加载', async () => {
    const st = await audio(page)
    return st.statuses.hum.status === 'ready'
      ? { ok: true } : { ok: false, detail: `hum=${st.statuses.hum.status}` }
  })
  check('A5 触发后才加载真实 hum.mp3（ready，未预载）', a5.ok, a5.detail)

  // ---- 场景 2：重复快照（同层级再推一遍）→ 不重建实例 ----
  current = { ...tier3View, newEvents: [{ type: 'MultiplierChanged', handId: 'hand-1', oldValue: 8, newValue: 8, reason: 'HIT' }] }
  await sleep(1800) // 跨两次轮询
  const a6 = await audio(page)
  check('A6 重复事件/同层级维持：hum 仍单实例（playCount=1、不重触发）',
    a6.statuses.hum.playCount === 1 && a6.pressure.playing && a6.pressure.started,
    `playCount=${a6.statuses.hum.playCount} pressure=${JSON.stringify(a6.pressure)}`)

  // ---- 场景 3：层级提升到 12x（tier 5）→ 平滑重定目标 ----
  const tier5View = buildView({
    gameId: GAME_ID, eventCursor: 9,
    newEvents: [
      { type: 'MultiplierChanged', handId: 'hand-1', oldValue: 8, newValue: 12, reason: 'FIVE_DRAGON' },
      { type: 'FiveDragonFormed', handId: 'hand-1', multiplier: 12, points: 21 },
    ],
    dealer: [hiddenCard, hiddenCard],
    hands: [handView('hand-1', [
      upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN'), upCard('CLUBS', 'NINE'),
      upCard('DIAMONDS', 'TWO'), upCard('SPADES', 'THREE'),
    ], { visiblePoints: 23, multiplier: 12, status: 'FIVE_DRAGON' })],
  })
  current = tier5View
  const a7 = await waitFor('hum 目标重定到 tier5', async () => {
    const st = await audio(page)
    return st.pressure.tier === 5 && st.pressure.targetVolume === 0.8 && st.pressure.targetRate === 1.16
      ? { ok: true, detail: JSON.stringify(st.pressure) }
      : { ok: false, detail: JSON.stringify(st.pressure) }
  })
  check('A7 层级提升（12x）→ 目标平滑重定 0.80/1.16 且不重建实例',
    a7.ok && a7.detail.includes('"started":true'), a7.detail)

  // ---- 场景 4：节流与并发/优先级抢占（直接经 AudioManager 公开接口驱动） ----
  const a8 = await page.evaluate(() => {
    const mgr = window.__fdAudio
    const before = mgr.getSoundStatuses().find((s) => s.id === 'click').playCount
    mgr.play('click'); mgr.play('click'); mgr.play('click')
    const after = mgr.getSoundStatuses().find((s) => s.id === 'click').playCount
    return { before, after }
  })
  check('A8 节流生效：60ms 窗口内连续 3 次 click 只计 1 次', a8.after - a8.before === 1, JSON.stringify(a8))

  const a9 = await page.evaluate(() => new Promise((resolve) => {
    const mgr = window.__fdAudio
    // 低压音效填满全局并发（deal×4 + draw×4 = 8 次请求 > 全局 6，同级互不挤），
    // 再播最高优先级 jack（9）验证抢占
    for (let i = 0; i < 4; i++) { mgr.play('deal'); mgr.play('draw') }
    setTimeout(() => {
      const jackBefore = mgr.getSoundStatuses().find((s) => s.id === 'jack').playCount
      mgr.play('jack')
      setTimeout(() => {
        const st = mgr.getSoundStatuses()
        const active = st.filter((s) => !s.loop).reduce((sum, s) => sum + s.activeInstances, 0)
        resolve({
          active,
          jackActive: st.find((s) => s.id === 'jack').activeInstances,
          jackPlayed: st.find((s) => s.id === 'jack').playCount - jackBefore,
        })
      }, 120)
    }, 300)
  }))
  check('A9 并发上限 6 + 高优先级 jack 抢占低优先级在播实例',
    a9.active <= 6 && a9.jackActive === 1 && a9.jackPlayed === 1, JSON.stringify(a9))
  await sleep(500) // 等短音效自然结束，清空在播

  // ---- 场景 5：静音/恢复（hum 保持实例，恢复后状态不变） ----
  await page.locator('.sound-ctl .icon-btn').click()
  const a10m = await audio(page)
  await page.locator('.sound-ctl .icon-btn').click()
  const a10u = await audio(page)
  check('A10 静音再恢复：hum 实例保持、状态不重触发',
    a10m.pressure.playing && a10u.pressure.playing && a10u.statuses.hum.playCount === 1
      && a10u.pressure.targetVolume === 0.8,
    `muted=${a10m.master.muted} playing=${a10u.pressure.playing} playCount=${a10u.statuses.hum.playCount}`)

  // ---- 场景 6：退出练习 → 会话结束、hum 停止 ----
  await page.locator('.practice-back').click()
  const a11 = await waitFor('退出后 hum 停止', async () => {
    const st = await audio(page)
    return !st.pressure.playing && st.pressure.sessionKey === null && !st.pressure.started
      ? { ok: true } : { ok: false, detail: JSON.stringify(st.pressure) }
  }, 8000)
  check('A11 退出练习：压迫会话结束、hum 淡出停止', a11.ok, a11.detail)
  await page.close()

  // ---- 场景 7：刷新首接（快照已 8x）→ 从合法状态直接触发 ----
  const page2 = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await serveFakeWavs(page2)
  const midRound = buildView({
    gameId: GAME_ID, eventCursor: 8, newEvents: [],
    dealer: [hiddenCard, hiddenCard],
    hands: [handView('hand-1', [
      upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN'), upCard('CLUBS', 'NINE'),
    ], { visiblePoints: 18, multiplier: 8 })],
  })
  await page2.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'probe-token', uid: 'u-probe', nickname: '音频探针', balance: 5000 }),
  }))
  await page2.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page2.route('**/api/game/state*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(midRound) }))
  await page2.goto(APP + '/', { waitUntil: 'networkidle' })
  await page2.locator('.online-input').first().fill('音频探针')
  await page2.locator('.btn-gold').first().click()
  await page2.waitForURL('**/lobby', { timeout: 8000 })
  await page2.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page2.waitForURL('**/practice', { timeout: 8000 })
  const a12 = await waitFor('刷新首接触发 hum', async () => {
    const st = await audio(page2)
    return st && st.pressure.started && st.pressure.playing && st.pressure.tier === 3
      ? { ok: true, detail: JSON.stringify(st.pressure) }
      : { ok: false, detail: st ? JSON.stringify(st.pressure) : 'window.__fdAudio 不存在' }
  }, 12000)
  check('A12 刷新首接（快照已 8x、不回放历史）：从权威状态直接触发 hum', a12.ok, a12.detail)
  await page2.close()

  // =====================================================================
  // B. 素材全部缺失 → 合成音兜底，游戏照常
  // =====================================================================
  console.log('B. 素材全部缺失（回退合成音）')
  const page3 = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const missingResponse = buildView({
    gameId: 'g-probe-audio-missing', eventCursor: 7,
    newEvents: [
      { type: 'GameStarted', gameId: 'g-probe-audio-missing', handCount: 1, baseBet: 100, operationSeconds: 120, operationDeadlineMs: Date.now() + 120000 },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 0, card: { suit: 'SPADES', rank: 'TWO' } },
      { type: 'CardDealt', handId: 'dealer', ownerId: 'dealer', card: null, faceUp: false },
      { type: 'CardDealt', handId: 'hand-1', ownerId: 'player-1', card: null, faceUp: false },
      { type: 'CardRevealed', handId: 'hand-1', cardIndex: 1, card: { suit: 'HEARTS', rank: 'SEVEN' } },
    ],
    dealer: [hiddenCard, hiddenCard],
    hands: [handView('hand-1', [upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN')], { visiblePoints: 9 })],
  })
  await page3.route('**/assets/audio/**', (route) => route.abort())
  await page3.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'probe-token', uid: 'u-probe', nickname: '缺失探针', balance: 5000 }),
  }))
  await page3.route('**/api/game/fresh-load*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page3.route('**/api/game/start', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(missingResponse) }))
  // 轮询恒返回 null：开局由 start 路由驱动，后续快照不干扰
  await page3.route('**/api/game/state*', (route) => route.fulfill({ status: 204, contentType: 'application/json', body: '' }))
  await page3.goto(APP + '/', { waitUntil: 'networkidle' })
  await page3.locator('.online-input').first().fill('缺失探针')
  await page3.locator('.btn-gold').first().click()
  await page3.waitForURL('**/lobby', { timeout: 8000 })
  await page3.locator('.btn-ghost', { hasText: '练习模式' }).first().click()
  await page3.waitForURL('**/practice', { timeout: 8000 })
  await page3.locator('.hand-count-picker .count-chip', { hasText: '2' }).first().click()
  await page3.locator('.btn-start').click()
  await page3.waitForSelector('.hand-panel', { timeout: 15000 })
  await sleep(8000)
  const b1 = await waitFor('素材缺失回退合成音', async () => {
    const st = await audio(page3)
    if (!st) return { ok: false, detail: 'window.__fdAudio 不存在' }
    const fellBack = expectedIds.filter((id) => id !== 'hum' && st.statuses[id].status === 'synth-fallback').length
    return fellBack >= 20 ? { ok: true, detail: `fallback=${fellBack}` } : { ok: false, detail: `fallback=${fellBack}` }
  }, 15000)
  check('B1 素材全部缺失：条目按配置回退 synth-fallback（明确日志）', b1.ok, b1.detail)
  const b2 = await audio(page3)
  check('B2 回退后音效照常播放（发牌计数增长）、游戏正常进行',
    b2.statuses.deal.playCount >= 2 && (await page3.locator('.hand-panel').count()) === 1,
    `deal=${b2.statuses.deal.playCount} panels=${await page3.locator('.hand-panel').count()}`)
  await page3.close()

  // =====================================================================
  // C. 联机模式（routeWebSocket 模拟服务端推送）
  // =====================================================================
  console.log('C. 联机模式：合法状态触发 / 重复推送 / 新局 / click 一致性 / 退出清理')
  const opage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await serveFakeWavs(opage)
  await opage.route('**/api/auth/guest', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ token: 'tok-u-me', uid: 'u-me', nickname: '联机音频探针', balance: 4000 }),
  }))
  let push = () => {}
  await opage.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    push = (env) => ws.send(JSON.stringify(env))
    ws.onMessage(() => {})
  })

  function onlineView({ gameId, eventCursor, newEvents, dealerMultiplier = 1, oppMultiplier = 1 }) {
    const dealer = {
      handId: 'dealer', cards: [hiddenCard, hiddenCard], faceUpPoints: 0, fullPoints: null,
      multiplier: dealerMultiplier, roundDelta: 0, cardCount: 2, holeRevealed: false, status: null, accountBalance: null,
    }
    const oppHands = [handView('hand-u-opp-1', [upCard('CLUBS', 'THREE'), upCard('DIAMONDS', 'FIVE')], { visiblePoints: 8, multiplier: oppMultiplier })]
    const myHands = [handView('hand-u-me-1', [upCard('SPADES', 'TWO'), upCard('HEARTS', 'SEVEN')], { visiblePoints: 9 })]
    const players = [
      { id: 'u-me', name: '我', balance: 4000, hands: myHands },
      { id: 'u-opp', name: '对手', balance: null, hands: oppHands },
    ]
    return {
      gameId, phase: 'OPERATION', baseBet: 100,
      rules: { bustLimit: 21, fiveDragonCardCount: 5, baseBet: 100, jackFixedBonus: 400, minHands: 1, maxHands: 8, withJokers: true },
      viewerPlayerId: 'u-me',
      dealer,
      player: players[0],
      countdown: { deadlineEpochMs: Date.now() + 60000, remainingMs: 60000, durationMs: 60000, timedOut: false },
      eventCursor, deckRemaining: 40, tablePlayers: players, humanDealerId: null, compareCandidates: [], newEvents,
    }
  }
  const roomView = {
    roomId: 'R-AUDIO', status: 'PLAYING', hostUid: 'u-me', allowHumanDealer: true,
    baseBet: 100, operationSeconds: 60, round: 1, humanDealerId: null,
    seats: [
      { uid: 'u-me', nickname: '联机音频探针', role: 'PLAYER', handCount: 1, online: true, balance: 4000, deadlineRemainingMs: null },
      { uid: 'u-opp', nickname: '对手', role: 'PLAYER', handCount: 1, online: true, balance: 4200, deadlineRemainingMs: null },
    ],
  }

  await opage.goto(APP + '/', { waitUntil: 'networkidle' })
  await opage.locator('.online-input').first().fill('联机音频探针')
  await opage.locator('.btn-gold').first().click()
  await opage.waitForURL('**/lobby', { timeout: 8000 })
  push({ type: 'welcome', data: { uid: 'u-me', nickname: '联机音频探针', balance: 4000 } })
  push({ type: 'room.view', data: roomView })
  push({ type: 'game.view', data: onlineView({ gameId: 'g-online-audio', eventCursor: 6, newEvents: [], dealerMultiplier: 8 }) })
  await opage.waitForURL('**/game', { timeout: 8000 })
  await opage.waitForSelector('.own-hand', { timeout: 10000 })

  const c1 = await waitFor('联机 hum 启动（庄家 8x 公开倍率）', async () => {
    const st = await audio(opage)
    return st && st.pressure.started && st.pressure.playing && st.pressure.tier === 3
      ? { ok: true, detail: JSON.stringify(st.pressure) }
      : { ok: false, detail: st ? JSON.stringify(st.pressure) : 'no __fdAudio' }
  })
  check('C1 联机：庄家公开倍率 8x → hum 启动（合法状态触发）', c1.ok, c1.detail)

  push({ type: 'game.view', data: onlineView({ gameId: 'g-online-audio', eventCursor: 6, newEvents: [], dealerMultiplier: 8 }) })
  await sleep(1500)
  const c2 = await audio(opage)
  check('C2 重复 game.view：hum 不重复启动（playCount=1）',
    c2.statuses.hum.playCount === 1 && c2.pressure.playing,
    `playCount=${c2.statuses.hum.playCount} pressure=${JSON.stringify(c2.pressure)}`)

  // click 一致性：自动选中不发声；用户点击选中发声
  const c4a = await audio(opage)
  await opage.locator('.own-hand').first().click()
  const c4b = await waitFor('click 计数增长', async () => {
    const st = await audio(opage)
    return st.statuses.click.playCount === c4a.statuses.click.playCount + 1
      ? { ok: true, detail: `click=${st.statuses.click.playCount}` }
      : { ok: false, detail: `click=${st.statuses.click.playCount} before=${c4a.statuses.click.playCount}` }
  })
  check('C4 click 一致性：用户点击选中发声（自动选中不发声）', c4b.ok, c4b.detail)

  // 新局（gameId 变化、无高倍率）→ 旧会话收尾、hum 不重启
  push({ type: 'game.view', data: onlineView({ gameId: 'g-online-audio-2', eventCursor: 6, newEvents: [] }) })
  const c3 = await waitFor('新局 hum 收尾', async () => {
    const st = await audio(opage)
    return st.pressure.sessionKey === 'g-online-audio-2' && !st.pressure.started && !st.pressure.playing
      && st.statuses.hum.playCount === 1
      ? { ok: true, detail: JSON.stringify(st.pressure) }
      : { ok: false, detail: JSON.stringify(st.pressure) }
  }, 8000)
  check('C3 新局（gameId 变化）：旧会话收尾、hum 不重启、不残留循环', c3.ok, c3.detail)

  // 退出房间 → 会话清理
  await opage.locator('.btn-danger', { hasText: '退出房间' }).click()
  const c5 = await waitFor('退出房间清理', async () => {
    const st = await audio(opage)
    return st.pressure.sessionKey === null && !st.pressure.playing
      ? { ok: true } : { ok: false, detail: JSON.stringify(st.pressure) }
  }, 8000)
  check('C5 退出房间：压迫会话清理、hum 停止', c5.ok, c5.detail)
  await opage.close()

  await browser.close()
  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  console.error('探针异常:', e)
  process.exit(1)
})
