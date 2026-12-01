/**
 * 联机链路冒烟测试（对本地 8080 后端，新规则口径）：
 * 游客登录 → 建房 → 加入 → 开局（双暗牌、不预扣）→ 操作 → 人类庄决策/提前比点 → 结算落库
 * → 断线重连 → 再来一局 → 快速匹配：庄+4玩家凑5立即开局（人类庄桌）。
 *
 * 说明：负余额门禁、系统庄 500 上限分流、系统庄桌组桌等账户资格规则
 * 由单元测试覆盖（RoomServiceTest / MatchmakingServiceTest，真实 SQLite 内存库
 * 直接构造余额 0/负数/超上限账号）。游客注册即 5000 筹码、系统无余额调整接口，
 * 冒烟脚本不再真实研磨低余额账号（成本高、依赖随机输赢）。
 * 用法：node scripts/ws-smoke.mjs [baseUrl]
 */
import { createRequire } from 'node:module'

// ws 依赖安装在前端目录（脚本目录无 package.json）
const require = createRequire(import.meta.url)
const WebSocket = require('../frontend/node_modules/ws')

const BASE = process.argv[2] ?? 'http://localhost:8080'
const WS = BASE.replace(/^http/, 'ws') + '/ws'

let passed = 0
let failed = 0
function check(name, cond, extra = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${extra}`)
  }
}

/** 一个联机客户端：收集推送，支持等待指定类型消息（最新快照独立缓存，不被 wait 消费）。 */
function makeClient(label) {
  const state = { ws: null, inbox: [], waiters: [], latest: {} }
  const pump = (env) => {
    state.latest[env.type] = env.data
    const w = state.waiters.find((x) => x.type === env.type)
    if (w) {
      state.waiters.splice(state.waiters.indexOf(w), 1)
      w.resolve(env)
    } else {
      state.inbox.push(env)
    }
  }
  return {
    label,
    inbox: state.inbox,
    async connect(token) {
      state.ws = new WebSocket(`${WS}?token=${token}`)
      state.ws.on('message', (d) => pump(JSON.parse(d.toString())))
      await new Promise((res, rej) => {
        state.ws.once('open', res)
        state.ws.once('error', rej)
      })
      return this.wait('welcome')
    },
    send(type, data) {
      state.ws.send(JSON.stringify({ type, data }))
    },
    wait(type, timeoutMs = 8000) {
      const existing = state.inbox.findIndex((e) => e.type === type)
      if (existing >= 0) {
        const [env] = state.inbox.splice(existing, 1)
        return Promise.resolve(env)
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} 等待 ${type} 超时`)), timeoutMs)
        state.waiters.push({
          type,
          resolve: (env) => {
            clearTimeout(timer)
            resolve(env)
          },
        })
      })
    },
    lastRoom() {
      return state.latest['room.view'] ?? null
    },
    lastGame() {
      return state.latest['game.view'] ?? null
    },
    lastError() {
      return state.latest['error'] ?? null
    },
    disconnect() {
      state.ws.close()
    },
    reconnect(token) {
      return this.connect(token)
    },
  }
}

async function guest(nickname) {
  const res = await fetch(`${BASE}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname }),
  })
  if (!res.ok) throw new Error(`guest 登录失败: ${res.status}`)
  return res.json()
}

async function records(token) {
  return fetch(`${BASE}/api/records?token=${token}`).then((r) => r.json())
}

/** 连续消费某类消息直到谓词满足（广播会积压历史快照，不能裸等第一条）。 */
async function waitUntil(client, type, pred, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try {
      const env = await client.wait(type, deadline - Date.now())
      last = env.data
      if (pred(env.data)) return env.data
    } catch {
      break
    }
  }
  throw new Error(`${client.label} 等待 ${type} 条件超时（最后状态 ${JSON.stringify(last ? {
    phase: last.phase, status: last.status, humanDealerId: last.humanDealerId,
    dealerStatus: last.dealer?.status, dealerHole: last.dealer?.holeRevealed,
  } : last)}）`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 把某玩家名下 PLAYING 手牌全部 STAND。 */
async function standAll(client) {
  const game = client.lastGame()
  if (!game || game.phase !== 'OPERATION') return
  for (const h of game.player.hands) {
    if (h.status === 'PLAYING') client.send('action.stand', { handId: h.id })
  }
}

async function main() {
  console.log(`冒烟目标: ${BASE}`)
  const a = await guest('冒烟甲')
  const b = await guest('冒烟乙')
  const c = await guest('冒烟庄')
  check('三个游客登录拿到 token', a.token && b.token && c.token)

  const A = makeClient('甲')
  const B = makeClient('乙')
  const C = makeClient('庄')
  const wa = await A.connect(a.token)
  check('甲连接收到 welcome', wa.data.uid === a.uid)

  A.send('room.create', { allowHumanDealer: true, handCount: 2 })
  const room = (await A.wait('room.view')).data
  check('建房返回房号', typeof room.roomId === 'string' && room.roomId.length === 6)
  check('建房即入座（余额为账号真实筹码）', room.seats.length === 1
    && room.seats[0].uid === a.uid && room.seats[0].balance === a.balance)
  const roomId = room.roomId

  await B.connect(b.token)
  B.send('room.join', { roomId, role: 'PLAYER', handCount: 3 })
  const roomB = (await B.wait('room.view')).data
  check('乙入座（3 组牌）', roomB.seats.length === 2 && roomB.seats[1].handCount === 3)

  await C.connect(c.token)
  C.send('room.join', { roomId, role: 'DEALER', handCount: 0 })
  const roomC = (await C.wait('room.view')).data
  const dealerSeat = roomC.seats.find((s) => s.role === 'DEALER')
  check('庄家入座且记录账号真实余额', dealerSeat && dealerSeat.uid === c.uid && dealerSeat.balance === c.balance)

  A.send('room.start')
  const gvA = (await A.wait('game.view')).data
  check('开局进入玩家操作阶段', gvA.phase === 'OPERATION')
  check('发牌后甲有两组手牌', gvA.player.hands.length === 2)
  check('开局不预扣筹码（余额 ≥ 5000，Jack 会 +400）', gvA.player.balance >= 5000)
  check('每组两张暗牌（自己可见自己的暗牌）', gvA.player.hands.every((h) => h.cards.length === 2))
  check('两张暗牌倍率 1x', gvA.player.hands.every((h) => h.multiplier === 1))
  check('倒计时窗口 = 60 + 4×组数', gvA.countdown && gvA.countdown.durationMs === (60 + 4 * 2) * 1000)
  check('牌堆剩余可见', gvA.deckRemaining === 54 - 2 * (1 + 2 + 3))
  const roomPlaying = await waitUntil(B, 'room.view', (r) => r.status === 'PLAYING')
  check('房间状态为对局中', roomPlaying.status === 'PLAYING')
  check('人类庄标识指向丙', roomPlaying.humanDealerUid === c.uid)

  // 乙视角的甲手牌：只有背面（暗牌隔离）
  const gvB = await waitUntil(B, 'game.view', (g) => (g.tablePlayers ?? []).some((p) => p.id === a.uid))
  const oppHands = gvB.tablePlayers.find((p) => p.id === a.uid).hands
  check('乙看不到甲的暗牌（全为背面、0 点）',
    oppHands.every((h) => h.cards.every((cd) => !cd.faceUp) && h.visiblePoints === 0))
  check('乙看不到甲的余额', gvB.tablePlayers.find((p) => p.id === a.uid).balance === null)
  check('甲看不到庄家暗牌', gvA.dealer.cards.every((cd) => !cd.faceUp) && gvA.dealer.fullPoints === null)

  // 双方全部停牌（全员结束后才进入庄家回合）
  await standAll(B)
  await standAll(A)
  await waitUntil(A, 'game.view', (g) => g.phase === 'DEALER_TURN')
  check('全员停牌进入庄家回合', true)

  // 庄家暗牌在全员结束操作时自动揭开；庄家停牌即终局结算
  const reveal = await waitUntil(C, 'game.view', (g) => g.dealer.holeRevealed)
  check('庄家暗牌自动揭开（两张全部翻开）', reveal.dealer.cards.every((cd) => cd.faceUp))
  C.send('action.dealer', { choice: 'STAND' })
  const settledRoom = await waitUntil(C, 'room.view', (r) => r.status === 'SETTLED')
  check('庄家决策后进入结算', settledRoom.status === 'SETTLED')

  // 结算落库：筹码守恒（玩家净盈亏之和 = 庄家净盈亏取负）
  const recA = await records(a.token)
  const recB = await records(b.token)
  const recC = await records(c.token)
  check('甲乙各有战绩记录', recA.records.length === 1 && recB.records.length === 1
    && recA.records[0].role === 'PLAYER' && recB.records[0].role === 'PLAYER')
  check('庄家有真实筹码战绩', recC.records.length === 1 && recC.records[0].role === 'DEALER')
  const playersNet = recA.records[0].netProfit + recB.records[0].netProfit
  check('庄家净盈亏 = 玩家净盈亏之和取负（筹码守恒）', recC.records[0].netProfit === -playersNet)
  check('庄家账号余额按真实结算更新', recC.balance === c.balance + recC.records[0].netProfit)

  // 断线重连：乙断开再连，应收到房间+对局快照
  B.disconnect()
  await sleep(300)
  const wb = await B.reconnect(b.token)
  check('重连收到 welcome', wb.data.uid === b.uid)
  const roomBack = await waitUntil(B, 'room.view', (r) => r.roomId === roomId && r.seats.find((s) => s.uid === b.uid)?.online === true)
  check('重连恢复房间视图', roomBack.roomId === roomId)
  check('重连后座位在线', roomBack.seats.find((s) => s.uid === b.uid).online === true)

  // 再来一局
  A.send('room.start')
  await waitUntil(A, 'game.view', (g) => g.gameId !== gvA.gameId && g.phase === 'OPERATION')
  check('再来一局重新进入操作阶段', true)
  const room2 = await waitUntil(A, 'room.view', (r) => r.round === 2)
  check('局数递增', room2.round === 2)
  A.disconnect()
  B.disconnect()
  C.disconnect()

  // ===== PVP 资格门禁（入队分流；负余额/超上限拒绝由单元测试覆盖）=====
  const fresh = await guest('门禁新高手')
  const D = makeClient('新高手')
  await D.connect(fresh.token)
  D.send('match.join', { role: 'PLAYER', handCount: 2 })
  let gateErr = null
  for (let i = 0; i < 8; i++) {
    await sleep(250)
    if (D.lastError() !== null) {
      gateErr = D.lastError()
      break
    }
  }
  check('超 500 上限的玩家可以入队（组桌时被系统庄桌分流）', gateErr === null,
    gateErr ? String(gateErr.message) : '')
  D.send('match.cancel')
  D.disconnect()

  // ===== 快速匹配 =====
  // 场景一：1 庄 + 4 玩家 → 凑满 5 人立即组桌开局（人类庄占座，余额不限）
  const m1 = []
  const m1defs = [
    ['匹庄', '匹配庄家'],
    ['匹玩一', '匹配玩家一'],
    ['匹玩二', '匹配玩家二'],
    ['匹玩三', '匹配玩家三'],
    ['匹玩四', '匹配玩家四'],
  ]
  for (const [label, nick] of m1defs) {
    const g = await guest(nick)
    const cl = makeClient(label)
    await cl.connect(g.token)
    m1.push({ client: cl, guest: g })
  }
  m1[0].client.send('match.join', { role: 'DEALER', handCount: 0 })
  for (let i = 1; i <= 3; i++) m1[i].client.send('match.join', { role: 'PLAYER', handCount: i + 1 })
  m1[4].client.send('match.join', { role: 'PLAYER', handCount: 5 }) // 第 5 人触发组桌
  const m1Views = await Promise.all(
    m1.map((m) => waitUntil(m.client, 'room.view', (r) => r.status === 'PLAYING')),
  )
  check('庄+4 玩家凑满 5 人立即开局', m1Views.every((r) => r.status === 'PLAYING'))
  check('五人分到同一桌', new Set(m1Views.map((r) => r.roomId)).size === 1)
  check('组桌为人类庄', m1Views[0].humanDealerUid === m1[0].guest.uid)
  check('庄家座位余额为账号真实余额', m1Views[0].seats.some(
    (s) => s.role === 'DEALER' && s.balance === m1[0].guest.balance))
  for (const m of m1) m.client.disconnect()

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((e) => {
  console.error('冒烟失败:', e.message)
  process.exit(1)
})
