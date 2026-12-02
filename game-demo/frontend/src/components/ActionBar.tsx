import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '../game/store'

/** 按张数倍率表推算下一张牌的倍率（1/1/2/4 → 8 或 12 视点数而定）。 */
function nextMultiplier(cardCount: number): number {
  return cardCount >= 4 ? 12 : [1, 2, 4][Math.min(cardCount, 3)] ?? 2
}

export default function ActionBar() {
  const view = useGameStore((s) => s.view)
  const display = useGameStore((s) => s.display)
  const busy = useGameStore((s) => s.busy)
  const selectedId = useGameStore((s) => s.selectedId)
  const hit = useGameStore((s) => s.hit)
  const stand = useGameStore((s) => s.stand)
  const restartGame = useGameStore((s) => s.restartGame)
  const dealerStepOnce = useGameStore((s) => s.dealerStepOnce)

  if (!view || !display) return null

  const hand = display.hands.find((h) => h.id === selectedId)
  const canOperate = view.phase === 'OPERATION' && hand?.status === 'PLAYING' && !busy
  // 爆牌后只能停牌（§5.2-4）：HIT 被禁用、STAND 保持可用
  const canHit = canOperate && !hand?.busted
  const canStand = canOperate
  const activeCount = display.hands.filter((h) => h.status === 'PLAYING').length

  const totalNet = display.hands.reduce((sum, h) => sum + (h.result?.playerDelta ?? 0), 0)

  return (
    <footer className="action-bar">
      <AnimatePresence mode="wait">
        {view.phase === 'OPERATION' && (
          <motion.div
            key="operate"
            className="action-operate"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
          >
            <div className="selected-info">
              {hand ? (
                <>
                  <span className="sel-name">正在操作：第 {display.hands.indexOf(hand) + 1} 组</span>
                  <span className="sel-detail">
                    {hand.busted ? (
                      <b className="sel-busted">已爆牌：只能停牌，等待比点</b>
                    ) : (
                      <>
                        {hand.points} 点 · 当前倍率 ×{hand.multiplier}
                        {hand.status === 'PLAYING' && (
                          <b className="sel-next">抽牌后 ×{nextMultiplier(hand.cards.length)}</b>
                        )}
                      </>
                    )}
                  </span>
                </>
              ) : (
                <span className="sel-detail">所有手牌均已结束操作</span>
              )}
              {activeCount > 0 && <span className="sel-active">操作中牌组：{activeCount}</span>}
            </div>
            <div className="action-buttons">
              <button
                className="btn btn-hit"
                disabled={!canHit}
                onClick={() => void hit()}
                title="抽牌：倍率按张数提升（快捷键 H）"
              >
                抽 牌<span className="btn-sub">HIT</span>
              </button>
              <button
                className="btn btn-stand"
                disabled={!canStand}
                onClick={() => void stand()}
                title="停牌：结束该组操作，进入待比点（快捷键 S）"
              >
                停 牌<span className="btn-sub">STAND</span>
              </button>
            </div>
            <div className="action-hint">点击牌组可切换操作目标 · 倍率按张数 1x/1x/2x/4x，五张 ≤21 点五小龙 12x、爆牌 8x · 结算 = 100×你的倍率×庄家倍率</div>
          </motion.div>
        )}

        {view.phase === 'DEALER_TURN' && (
          <motion.div
            key="dealer"
            className="action-dealer"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
          >
            <span className="dealer-turn-text">庄家回合进行中……</span>
            <button className="btn btn-ghost" disabled={busy} onClick={() => void dealerStepOnce()}>
              推进庄家决策
            </button>
          </motion.div>
        )}

        {view.phase === 'SETTLED' && (
          <motion.div
            key="settled"
            className="action-settled"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
          >
            <span className={`settle-total ${totalNet > 0 ? 'is-win' : totalNet < 0 ? 'is-lose' : 'is-even'}`}>
              本局总盈亏 {totalNet > 0 ? '+' : ''}
              {totalNet.toLocaleString()}
            </span>
            <button className="btn btn-again" onClick={() => void restartGame()}>
              再来一局<span className="btn-sub">RESTART</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </footer>
  )
}
