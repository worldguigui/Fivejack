import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '../game/store'

/** 结算横幅：数字一律来自服务端 HandSettled / BalanceChanged 事件。 */
export default function SettlementBanner() {
  const display = useGameStore((s) => s.display)
  const phase = useGameStore((s) => s.view?.phase)
  const busy = useGameStore((s) => s.busy)
  if (phase !== 'SETTLED' || !display || busy) return null

  const totalNet = display.hands.reduce((sum, h) => sum + (h.result?.netProfit ?? 0), 0)
  const wins = display.hands.filter((h) => h.result && ['WIN', 'FIVE_DRAGON_WIN', 'JACK_WIN'].includes(h.result.outcome)).length
  const losses = display.hands.filter((h) => h.result && ['LOSE', 'BUST_LOSS'].includes(h.result.outcome)).length
  const pushes = display.hands.length - wins - losses

  return (
    <AnimatePresence>
      <motion.div
        className={`settlement-banner ${totalNet > 0 ? 'is-win' : totalNet < 0 ? 'is-lose' : 'is-even'}`}
        initial={{ opacity: 0, y: -40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ type: 'spring', stiffness: 180, damping: 20 }}
      >
        <div className="settle-title">{totalNet > 0 ? '胜利结算' : totalNet < 0 ? '败局结算' : '平局结算'}</div>
        <div className="settle-amount">
          {totalNet > 0 ? '+' : ''}
          {totalNet.toLocaleString()}
          <span className="settle-unit">筹码</span>
        </div>
        <div className="settle-breakdown">
          胜 {wins} · 负 {losses} · 退 {pushes}
        </div>
      </motion.div>
    </AnimatePresence>
  )
}
