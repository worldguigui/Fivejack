import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '../game/store'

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
            <div className="action-buttons">
              <button className="btn btn-hit" disabled={!canHit} onClick={() => void hit()}>抽牌</button>
              <button className="btn btn-stand" disabled={!canStand} onClick={() => void stand()}>停牌</button>
            </div>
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
            <button className="btn btn-ghost" disabled={busy} onClick={() => void dealerStepOnce()}>
              庄家走一步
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
            <button className="btn btn-again" onClick={() => void restartGame()}>
              再来一局
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </footer>
  )
}
