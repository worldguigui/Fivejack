/**
 * 完整对局验证脚本：通过前端同一套 HTTP API 实际游玩一整局。
 * 用法：node scripts/playthrough.mjs [手牌组数]
 */
const BASE = process.env.BASE || 'http://localhost:5173'

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(data)}`)
  return data
}

async function get(path) {
  const res = await fetch(BASE + path)
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  return res.json()
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const handCount = Number(process.argv[2] ?? 4)
  let cursor = 0
  let typesSeen = new Set()

  console.log(`=== 开局：${handCount} 组手牌 ===`)
  let view = await post('/api/game/start', { handCount, operationSeconds: 90 })
  const recordEvents = (v) => {
    for (const e of v.newEvents ?? []) {
      typesSeen.add(e.type)
      if (e.type === 'CardDealt' && !e.faceUp && e.card != null && e.ownerId !== 'player-1') {
        throw new Error('信息泄露：无权观察者收到了暗牌牌面')
      }
    }
    cursor = Math.max(cursor, v.eventCursor)
  }
  recordEvents(view)
  console.log(`开局事件 ${view.newEvents.length} 条，阶段=${view.phase}，余额=${view.player.balance}`)

  // 简单策略：每组最多抽 1~2 张（低于 14 点抽，低于 19 且已抽过一次再抽一次），否则停牌
  let round = 0
  while (view.phase === 'OPERATION') {
    round++
    const active = view.player.hands.filter((h) => h.status === 'ACTIVE')
    if (active.length === 0) break
    const target = active.find((h) => h.visiblePoints < (round === 1 ? 15 : 18))
    if (!target) {
      for (const h of active) {
        view = await post('/api/game/action', { handId: h.id, type: 'STAND' })
        recordEvents(view)
      }
      break
    }
    view = await post('/api/game/action', { handId: target.id, type: 'HIT' })
    recordEvents(view)
    const hit = view.player.hands.find((h) => h.id === target.id)
    console.log(
      `HIT ${target.id}: ${hit.visiblePoints} 点 ×${hit.multiplier}${hit.status !== 'ACTIVE' ? ` [${hit.status}]` : ''}`,
    )
    if (hit.status === 'BUSTED') console.log(`  -> ${target.id} 爆牌！`)
    if (hit.status === 'FIVE_DRAGON') console.log(`  -> 五小龙！×${hit.multiplier}`)
  }

  if (view.phase === 'OPERATION') {
    for (const h of view.player.hands.filter((h) => h.status === 'ACTIVE')) {
      view = await post('/api/game/action', { handId: h.id, type: 'STAND' })
      recordEvents(view)
    }
  }

  console.log(`=== 庄家回合 phase=${view.phase} ===`)
  let steps = 0
  while (view.phase === 'DEALER_TURN' && steps < 12) {
    await sleep(150)
    view = await post('/api/game/dealer-action')
    recordEvents(view)
    steps++
    const statuses = view.newEvents.map((e) => e.type).join(',')
    console.log(`dealer-action #${steps}: ${statuses || '(等待)'}`)
    if (view.newEvents.some((e) => e.type === 'HandSettled')) break
  }

  // 等服务端自动步进完成
  for (let i = 0; i < 30 && view.phase !== 'SETTLED'; i++) {
    await sleep(400)
    view = await get(`/api/game/state?since=${cursor}`)
    recordEvents(view)
  }

  console.log(`=== 结算 phase=${view.phase} ===`)
  if (view.phase !== 'SETTLED') throw new Error('对局未能完成结算！')

  let totalNet = 0
  for (const h of view.player.hands) {
    if (!h.result) throw new Error(`${h.id} 没有结算结果（前端不得自行推断胜负）`)
    totalNet += h.result.netProfit
    console.log(
      `${h.id}: ${h.cards.length}张 ${h.visiblePoints}点 ×${h.multiplier} -> ${h.result.outcome} (返还${h.result.payout}, 净${h.result.netProfit}) ${h.result.earlyComparison ? '[提前比点]' : ''}`,
    )
  }
  console.log(`庄家: ${view.dealer.cardCount}张 ${view.dealer.fullPoints}点 status=${view.dealer.status}`)
  const expectedBalance = 5000 + totalNet
  console.log(`余额: ${view.player.balance} (期望 ${expectedBalance}) 净收益 ${totalNet}`)
  if (view.player.balance !== expectedBalance) throw new Error('余额与结算不一致！')

  // 必要事件存在性检查
  const required = ['GameStarted', 'BalanceChanged', 'CardDealt', 'HandSettled']
  for (const t of required) {
    if (!typesSeen.has(t)) throw new Error(`缺少必要事件 ${t}`)
  }
  console.log(`=== 完整对局验证通过 ✓  事件类型: ${[...typesSeen].sort().join(', ')} ===`)
}

main().catch((e) => {
  console.error('FAIL:', e.message)
  process.exit(1)
})
