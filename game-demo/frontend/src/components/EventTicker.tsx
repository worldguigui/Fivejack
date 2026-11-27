import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '../game/store'

/** 游戏事件提示条：事件驱动的旁白（不由组件自行推断）。 */
export default function EventTicker() {
  const ticker = useGameStore((s) => s.ticker)
  const recent = ticker.slice(-6)

  return (
    <div className="event-ticker" aria-live="polite">
      <AnimatePresence initial={false}>
        {recent.map((t) => (
          <motion.div
            key={t.id}
            className={`ticker-line ticker-${t.kind}`}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          >
            <span className="ticker-dot" />
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
