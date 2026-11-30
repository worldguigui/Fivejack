/**
 * 联机链路冒烟测试（对本地 8080 后端）：
 * 游客登录 → 建房 → 加入 → 开局 → 操作 → 庄家决策 → 结算落库 → 断线重连 → 再来一局
 * → 快速匹配三条链路（庄+4玩家凑5立即开局 / 5玩家自动补系统庄 / 2人满 10 秒阈值开局）。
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

/** 一个联机客户端：收集推送，支持等待指定类型消息。 */
function makeClient(label) {
  const state = { ws: null, inbox: [], waiters: [], closed: false }
  const pump = (env) => {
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
      const arr = state.inbox.filter((e) => e.type === 'room.view')
      return arr.length ? arr[arr.length - 1].data : null
    },
    lastGame() {
      const arr = state.inbox.filter((e) => e.type === 'game.view')
      return arr.length ? arr[arr.length - 1].data : null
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
  throw new Error(`${client.label} 等待 ${type} 条件超时（最后状态 ${JSON.stringify(last?.status ?? last?.phase ?? last)}）`)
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
  check('建房即入座', room.seats.length === 1 && room.seats[0].uid === a.uid)
  const roomId = room.roomId

  await B.connect(b.token)
  B.send('room.join', { roomId, role: 'PLAYER', handCount: 3 })
  const roomB = (await B.wait('room.view')).data
  check('乙入座（3 组牌）', roomB.seats.length === 2 && roomB.seats[1].handCount === 3)

  await C.connect(c.token)
  C.send('room.join', { roomId, role: 'DEALER', handCount: 0 })
  const roomC = (await C.wait('room.view')).data
  check('庄家入座且余额 0', roomC.seats.some((s) => s.role === 'DEALER' && s.balance === 0))

  A.send('room.start')
  const gvA = (await A.wait('game.view')).data
  check('开局进入玩家操作阶段', gvA.phase === 'OPERATION')
  check('发牌后每人两组手牌', gvA.player.hands.length === 2)
  const roomPlaying = await waitUntil(B, 'room.view', (r) => r.status === 'PLAYING')
  check('房间状态为对局中', roomPlaying.status === 'PLAYING')
  check('人类庄标识指向丙', roomPlaying.humanDealerUid === c.uid)

  // 双方全部停牌
  const standAll = async (client, game) => {
    for (const h of game.player.hands) {
      if (h.status === 'ACTIVE') client.send('action.stand', { handId: h.id })
    }
  }
  await standAll(B, (await B.wait('game.view')).data)
  await standAll(A, gvA)
  await waitUntil(A, 'game.view', (g) => g.phase === 'DEALER_TURN')
  check('全员停牌进入庄家回合', true)

  // 庄家：先揭暗牌，再 STAND 结束
  C.send('action.dealer', { choice: 'STAND' })
  await C.wait('game.view')
  C.send('action.dealer', { choice: 'STAND' })
  const settledRoom = await waitUntil(C, 'room.view', (r) => r.status === 'SETTLED')
  check('庄家决策后进入结算', settledRoom.status === 'SETTLED')

  // 结算落库查询
  const recA = await fetch(`${BASE}/api/records?token=${a.token}`).then((r) => r.json())
  check('甲有战绩记录', recA.records.length === 1 && recA.records[0].role === 'PLAYER')
  const recC = await fetch(`${BASE}/api/records?token=${c.token}`).then((r) => r.json())
  check('庄家有镜像战绩', recC.records.length === 1 && recC.records[0].role === 'DEALER')

  // 断线重连：乙断开再连，应收到房间+对局快照
  B.disconnect()
  await new Promise((r) => setTimeout(r, 300))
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

  // ===== 快速匹配 =====
  const matchClient = async (label, nickname) => {
    const g = await guest(nickname)
    const c = makeClient(label)
    await c.connect(g.token)
    return { client: c, guest: g }
  }

  // 场景一：1 庄 + 4 玩家 → 凑满 5 人立即组桌开局（人类庄占座）
  const m1 = []
  for (const [label, nick] of [
    ['匹庄', '匹配庄家'],
    ['匹玩一', '匹配玩家一'],
    ['匹玩二', '匹配玩家二'],
    ['匹玩三', '匹配玩家三'],
    ['匹玩四', '匹配玩家四'],
  ]) {
    m1.push(await matchClient(label, nick))
  }
  m1[0].client.send('match.join', { role: 'DEALER', handCount: 0 })
  for (let i = 1; i <= 3; i++) m1[i].client.send('match.join', { role: 'PLAYER', handCount: i + 1 })
  m1[4].client.send('match.join', { role: 'PLAYER', handCount: 5 }) // 第 5 人触发组桌
  const m1Views = await Promise.all(
    m1.map((m) => waitUntil(m.client, 'room.view', (r) => r.status === 'PLAYING')),
  )
  check('庄+4 玩家凑满 5 人立即开局', m1Views.every((r) => r.status === 'PLAYING'))
  check('五人分到同一桌', new Set(m1Views.map((r) => r.roomId)).size === 1)
  check('组桌为人类庄（庄记镜像）', m1Views[0].humanDealerUid === m1[0].guest.uid)
  check('庄家座位余额 0', m1Views[0].seats.some((s) => s.role === 'DEALER' && s.balance === 0))
  const m1Hands = m1Views[0].seats
    .filter((s) => s.role === 'PLAYER')
    .map((s) => s.handCount)
    .sort((x, y) => x - y)
  check('各玩家自选组数带入牌局', JSON.stringify(m1Hands) === JSON.stringify([2, 3, 4, 5]))
  for (const m of m1) m.client.disconnect()

  // 场景二：5 个玩家无庄 → 自动补系统庄开局
  const m2 = []
  for (const [label, nick] of [
    ['系玩一', '系统庄玩家一'],
    ['系玩二', '系统庄玩家二'],
    ['系玩三', '系统庄玩家三'],
    ['系玩四', '系统庄玩家四'],
    ['系玩五', '系统庄玩家五'],
  ]) {
    m2.push(await matchClient(label, nick))
  }
  for (let i = 0; i < 4; i++) m2[i].client.send('match.join', { role: 'PLAYER', handCount: 2 })
  m2[4].client.send('match.join', { role: 'PLAYER', handCount: 2 }) // 第 5 人触发组桌
  const m2Views = await Promise.all(
    m2.map((m) => waitUntil(m.client, 'room.view', (r) => r.status === 'PLAYING')),
  )
  check('5 玩家自动补系统庄开局', m2Views.every((r) => r.status === 'PLAYING' && r.humanDealerUid === null))
  check('系统庄桌五座满员', new Set(m2Views.map((r) => r.roomId)).size === 1 && m2Views[0].seats.length === 5)
  for (const m of m2) m.client.disconnect()

  // 场景三：2 人排队，最早入队满 10 秒后开局（阈值；庄家落单 60s 取消由单测假时钟覆盖）
  const p1 = await matchClient('阈玩一', '阈值玩家一')
  const p2 = await matchClient('阈玩二', '阈值玩家二')
  p1.client.send('match.join', { role: 'PLAYER', handCount: 2 })
  await new Promise((r) => setTimeout(r, 1000))
  p2.client.send('match.join', { role: 'PLAYER', handCount: 2 })
  const t0 = Date.now()
  const m3View = await waitUntil(p1.client, 'room.view', (r) => r.status === 'PLAYING', 20000)
  check('2 人排队满 10 秒阈值开局', Date.now() - t0 >= 8000) // 最早入队 +10s，sweep 500ms 节奏
  check('阈值桌 2 座 + 系统庄', m3View.seats.length === 2 && m3View.humanDealerUid === null)
  p1.client.disconnect()
  p2.client.disconnect()

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((e) => {
  console.error('冒烟失败:', e.message)
  process.exit(1)
})
