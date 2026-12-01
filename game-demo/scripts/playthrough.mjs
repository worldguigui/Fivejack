/**
 * 完整对局验证脚本（练习模式 HTTP API，新规则口径）：
 * 不预扣底注、张数倍率、爆牌不结算、结算 = 100×玩家倍率×庄家倍率。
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
  let view = await post('/api/game/start', { handCount })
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
  // 新规则：开局不预扣筹码（余额只可能因 Jack 结算增加）
  if (view.player.balance < 5000 || (view.player.balance - 5000) % 400 !== 0) {
    throw new Error(`开局不应预扣筹码：余额 ${view.player.balance} 异常`)
  }
  // 新规则：每人每组两张暗牌
  for (const h of view.player.hands) {
    if (h.cards.length !== 2) throw new Error(`${h.id} 发牌后不是两张牌`)
    if (h.multiplier !== 1) throw new Error(`${h.id} 两张牌倍率应为 1x`)
  }
  if (view.deckRemaining !== 54 - 2 * (handCount + 1)) {
    throw new Error(`牌堆剩余 ${view.deckRemaining} 与预期不符`)
  }

  // 简单策略：低于 15 点抽一张，否则停牌
  let round = 0
  while (view.phase === 'OPERATION') {
    round++
    const active = view.player.hands.filter((h) => h.status === 'PLAYING')
    if (active.length === 0) break
    const target = active.find((h) => h.visiblePoints < 15)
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
      `HIT ${target.id}: ${hit.visiblePoints} 点 ×${hit.multiplier}${hit.status !== 'PLAYING' ? ` [${hit.status}]` : ''}`,
    )
    if (hit.status === 'BUST') console.log(`  -> ${target.id} 爆牌！停止抽牌，等待比点（不结算）`)
    if (hit.status === 'FIVE_DRAGON') console.log(`  -> 五小龙！×${hit.multiplier}`)
  }

  if (view.phase === 'OPERATION') {
    for (const h of view.player.hands.filter((h) => h.status === 'PLAYING')) {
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

  let totalDelta = 0
  for (const h of view.player.hands) {
    if (!h.result) throw new Error(`${h.id} 没有结算结果（前端不得自行推断胜负）`)
    totalDelta += h.result.playerDelta
    const expect = h.result.outcome === 'PUSH' ? 0
      : h.result.outcome === 'JACK_WIN' ? 400
        : 100 * h.result.playerMultiplier * h.result.dealerMultiplier
    if (Math.abs(h.result.amount) !== expect) {
      throw new Error(`${h.id} 结算金额 ${h.result.amount} ≠ 100×${h.result.playerMultiplier}×${h.result.dealerMultiplier}（或固定 400/0）`)
    }
    if (h.result.playerDelta !== (h.result.outcome === 'WIN' ? h.result.amount
      : h.result.outcome === 'JACK_WIN' ? 400
        : h.result.outcome === 'LOSE' ? -h.result.amount : 0)) {
      throw new Error(`${h.id} playerDelta 与 outcome/amount 不一致`)
    }
    console.log(
      `${h.id}: ${h.cards.length}张 ${h.visiblePoints}点 ×${h.multiplier} vs 庄×${h.result.dealerMultiplier} -> ${h.result.outcome} (${h.result.note}) ${h.result.earlyComparison ? '[提前比点]' : ''}`,
    )
  }
  console.log(`庄家: ${view.dealer.cardCount}张 ${view.dealer.fullPoints}点 ×${view.dealer.multiplier} status=${view.dealer.status}`)
  const expectedBalance = 5000 + totalDelta
  console.log(`余额: ${view.player.balance} (期望 ${expectedBalance}) 本局净盈亏 ${totalDelta}`)
  if (view.player.balance !== expectedBalance) throw new Error('余额与结算不一致！')

  // 必要事件存在性检查
  const required = ['GameStarted', 'CardDealt', 'HandSettled']
  for (const t of required) {
    if (!typesSeen.has(t)) throw new Error(`缺少必要事件 ${t}`)
  }
  console.log(`=== 完整对局验证通过 ✓  事件类型: ${[...typesSeen].sort().join(', ')} ===`)
}

main().catch((e) => {
  console.error('FAIL:', e.message)
  process.exit(1)
})
