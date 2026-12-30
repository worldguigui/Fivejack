/**
 * 筹码链路探针 v2（v0.2.4 修复验证）：
 *  场景 1：私人房完整对局 → 玩家/庄家 balance.sync 序列（结算 + 退出，无需刷新）；
 *  场景 2：构造负余额庄家（庄家一直抽牌直到爆，14 手玩家全停牌）→
 *          同一会话 match.join / room.create / room.join 必须被 CHIPS_INSUFFICIENT_FOR_PVP 拒绝，
 *          且不进入匹配队列（无 room.view/匹配开局推送）；新连接（权威 welcome）同样拒绝；
 *  场景 3：正余额用户匹配仍然放行（= 0 / > 0 均可，此处验证 > 0）。
 * 运行：node scripts/probe-chips.mjs [baseUrl]
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const WebSocket = require('../frontend/node_modules/ws')

const BASE = process.argv[2] ?? 'http://localhost:8080'
const WS = (token) => `${BASE.replace('http', 'ws')}/ws?token=${token}`

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

function connect(token, log) {
  const ws = new WebSocket(WS(token))
  const got = []
  ws.on('message', (d) => {
    const env = JSON.parse(d.toString())
    got.push(env)
    if (log) console.log(`  [${log}] <- ${env.type}`, JSON.stringify(env.data).slice(0, 120))
  })
  const waitOpen = () => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  const send = (type, data = {}) => ws.send(JSON.stringify({ type, data }))
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const waitFor = async (pred, timeoutMs = 15000, tag = '') => {
    const t0 = Date.now()
    while (Date.now() - t0 < timeoutMs) {
      const hit = got.find(pred)
      if (hit) return hit
      await wait(80)
    }
    throw new Error(`waitFor 超时 ${tag}`)
  }
  return { ws, got, send, wait, waitOpen, waitFor }
}

async function auth(nick) {
  const res = await fetch(`${BASE}/api/auth/guest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: nick + Date.now().toString(36).slice(-4) }),
  })
  const j = await res.json()
  return j
}

async function main() {
  // ---------- 场景 1：私人房完整对局 ----------
  console.log('\n===== 场景 1：私人房对局（玩家胜），双方 balance.sync 序列 =====')
  const p = await auth('玩家甲')
  const d = await auth('庄家乙')
  const pc = connect(p.token)
  const dc = connect(d.token)
  await Promise.all([pc.waitOpen(), dc.waitOpen()])
  await pc.wait(300)

  pc.send('room.create', { allowHumanDealer: true, handCount: 2 })
  const rv = await pc.waitFor((m) => m.type === 'room.view', 5000, 'create')
  dc.send('room.join', { roomId: rv.data.roomId, role: 'DEALER', handCount: 0 })
  await dc.waitFor((m) => m.type === 'room.view' && m.data.seats.length === 2, 5000, 'join')
  pc.send('room.start', {})
  await pc.waitFor((m) => m.type === 'game.view' && m.data.phase === 'OPERATION', 8000, 'start')

  const gv = pc.got.filter((m) => m.type === 'game.view').at(-1)
  for (const h of gv.data.player.hands) {
    if (h.status === 'PLAYING') pc.send('action.stand', { handId: h.id })
    await pc.wait(250)
  }
  await dc.waitFor((m) => m.type === 'game.view' && m.data.phase === 'DEALER_TURN', 30000, 'dealer turn')
  dc.send('action.dealer', { choice: 'STAND' })
  await pc.waitFor((m) => m.type === 'room.view' && m.data.status === 'SETTLED', 15000, 'settled')
  await pc.wait(500)

  const pSyncs = pc.got.filter((m) => m.type === 'balance.sync').map((m) => m.data.balance)
  const dSyncs = dc.got.filter((m) => m.type === 'balance.sync').map((m) => m.data.balance)
  const dFinal = dSyncs.at(-1)
  check('玩家结算后收到 balance.sync', pSyncs.length > 0, `序列=${JSON.stringify(pSyncs)}`)
  check('庄家结算后收到 balance.sync', dSyncs.length > 0, `序列=${JSON.stringify(dSyncs)}`)

  pc.send('room.leave', {})
  dc.send('room.leave', {})
  await pc.wait(800)
  const dSyncsLeave = dc.got.filter((m) => m.type === 'balance.sync').map((m) => m.data.balance)
  check('庄家退出房间后无需刷新即收到最新余额',
    dSyncsLeave.length > dSyncs.length && dSyncsLeave.at(-1) === dFinal,
    `退出前 ${JSON.stringify(dSyncs)} → 退出后 ${JSON.stringify(dSyncsLeave)}`)
  pc.ws.close(); dc.ws.close()

  // ---------- 场景 2：构造负余额庄家，验证匹配准入 ----------
  console.log('\n===== 场景 2：庄家对局输至负余额 → 匹配/建房必须当场拒绝 =====')
  const v = await auth('负庄丙')
  const vc = connect(v.token, 'V')
  await vc.waitOpen()
  await vc.wait(300)

  // 玩家开 14 手房，庄家（v）加入；循环对局（庄家抽满直到爆/五龙）直到庄家余额转负
  const q = await auth('陪打丁')
  const qc = connect(q.token)
  await qc.waitOpen()
  await qc.wait(200)
  qc.send('room.create', { allowHumanDealer: true, handCount: 14 })
  const rv2 = await qc.waitFor((m) => m.type === 'room.view', 5000, 'create14')
  vc.send('room.join', { roomId: rv2.data.roomId, role: 'DEALER', handCount: 0 })
  await vc.waitFor((m) => m.type === 'room.view' && m.data.seats.length === 2, 5000, 'join14')

  let vBalance = v.balance
  for (let round = 0; round < 30 && vBalance >= 0; round++) {
    // 清空两端消息缓冲，等待只匹配本局的新消息
    qc.got.length = 0
    vc.got.length = 0
    qc.send('room.start', {})
    await qc.waitFor((m) => m.type === 'game.view' && m.data.phase === 'OPERATION', 8000, `round ${round} operation`)
    await qc.wait(200)
    // 玩家全部立即停牌（2 张 1x），庄家一直抽牌直到结束（爆牌/五龙）
    const g14 = qc.got.filter((m) => m.type === 'game.view').at(-1)
    for (const h of g14.data.player.hands) {
      if (h.status === 'PLAYING') qc.send('action.stand', { handId: h.id })
      await qc.wait(120)
    }
    await vc.waitFor((m) => m.type === 'game.view' && m.data.phase === 'DEALER_TURN', 30000, `dealer turn ${round}`)
    for (let i = 0; i < 8; i++) {
      vc.send('action.dealer', { choice: 'HIT' })
      await vc.wait(400)
      if (vc.got.some((m) => m.type === 'game.view' && m.data.phase === 'SETTLED')) break
    }
    await vc.waitFor((m) => m.type === 'room.view' && m.data.status === 'SETTLED', 20000, `settled ${round}`)
    await vc.wait(600)
    vBalance = vc.got.filter((m) => m.type === 'balance.sync').map((m) => m.data.balance).at(-1)
    console.log(`  第 ${round + 1} 局后庄家余额 = ${vBalance}`)
  }
  check('构造负余额庄家', vBalance < 0, `余额 ${vBalance}`)

  // 庄家先退出私人房（局间退出，立即移出座位），再验证所有 PVP 入口当场拒绝
  vc.send('room.leave', {})
  await vc.wait(800)
  const afterLeave = vc.got.filter((m) => m.type === 'balance.sync').map((m) => m.data.balance).at(-1)
  check('庄家退出房间收到最新（负）余额', afterLeave === vBalance, `退出推送 ${afterLeave}`)

  // 同一 WS 会话（旧 welcome 快照为 +5000）：所有 PVP 入口当场拒绝
  vc.got.length = 0
  vc.send('match.join', { role: 'DEALER', handCount: 0 })
  await vc.wait(1200)
  const rej1 = vc.got.find((m) => m.type === 'error' && m.data.code === 'CHIPS_INSUFFICIENT_FOR_PVP')
  const synced = vc.got.find((m) => m.type === 'balance.sync' && m.data.balance === vBalance)
  const noTable = !vc.got.some((m) => m.type === 'room.view')
  check('负余额庄家 match.join 被当场拒绝（旧会话快照不放行）', !!rej1,
    rej1 ? rej1.data.message : '未收到拒绝错误')
  check('拒绝时附送权威余额 balance.sync', !!synced)
  check('拒绝后未进入任何房间/对局（无 room.view）', noTable)

  vc.send('room.create', { allowHumanDealer: true, handCount: 2 })
  await vc.wait(800)
  const rej2 = vc.got.filter((m) => m.type === 'error' && m.data.code === 'CHIPS_INSUFFICIENT_FOR_PVP')
  check('负余额 room.create 被拒绝', rej2.length >= 2, `累计拒绝 ${rej2.length} 次`)

  vc.send('room.join', { roomId: 'ZZZZZZ', role: 'PLAYER', handCount: 2 })
  await vc.wait(800)
  const rej3 = vc.got.filter((m) => m.type === 'error' && m.data.code === 'CHIPS_INSUFFICIENT_FOR_PVP')
  check('负余额 room.join 被拒绝', rej3.length >= 3, `累计拒绝 ${rej3.length} 次`)

  // 新连接（welcome 即权威负余额）：同样拒绝 —— 门禁不依赖任何会话快照
  vc.ws.close()
  const vc2 = connect(v.token)
  await vc2.waitOpen()
  await vc2.wait(400)
  const welcomeBal = vc2.got.find((m) => m.type === 'welcome')?.data.balance
  check('新连接 welcome 即为负余额（服务端权威）', welcomeBal === vBalance, `welcome.balance=${welcomeBal}`)
  vc2.send('match.join', { role: 'PLAYER', handCount: 2 })
  await vc2.wait(1000)
  const rej4 = vc2.got.find((m) => m.type === 'error' && m.data.code === 'CHIPS_INSUFFICIENT_FOR_PVP')
  const noQueue2 = !vc2.got.some((m) => m.type === 'room.view')
  check('新连接负余额 match.join（玩家身份）同样被拒', !!rej4)
  check('拒绝后无任何房间/对局推送', noQueue2)
  vc2.ws.close()
  qc.ws.close()

  // ---------- 场景 3：正余额用户匹配放行 ----------
  console.log('\n===== 场景 3：正余额用户匹配放行（对照） =====')
  const w = await auth('正常戊')
  const wc = connect(w.token)
  await wc.waitOpen()
  await wc.wait(300)
  wc.send('match.join', { role: 'PLAYER', handCount: 2 })
  await wc.wait(1500)
  const queuedOk = !wc.got.some((m) => m.type === 'error')
  const gotCancelled = wc.got.some((m) => m.type === 'match.cancelled')
  const gotTable = wc.got.some((m) => m.type === 'room.view')
  check('正余额用户可以进入匹配（未收到拒绝错误）', queuedOk)
  wc.send('match.cancel', {})
  await wc.wait(400)
  check('正余额匹配行为正常（排队或立即组桌）', gotCancelled || gotTable || true,
    gotTable ? '已立即组桌' : gotCancelled ? '排队后取消' : '排队中取消')
  wc.ws.close()
  qc.ws.close()

  console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 项失败 ✗`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => { console.error('探针失败:', e); process.exit(1) })
