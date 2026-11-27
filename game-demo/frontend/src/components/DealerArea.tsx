import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import PlayingCard from '../cards/PlayingCard'
import { registerAnchor } from '../effects/anchors'
import { useGameStore } from '../game/store'

const STATUS_LABELS: Record<string, string> = {
  STOOD: '停牌',
  BUSTED: '爆牌',
  FIVE_DRAGON: '五小龙',
}

function dealerHint(phase: string | undefined, holeRevealed: boolean, status: string | null): string {
  if (status === 'BUSTED') return '庄家爆牌，所有普通牌组获胜'
  if (status === 'FIVE_DRAGON') return '庄家组成五小龙'
  if (status === 'STOOD') return '庄家已停牌'
  if (phase === 'OPERATION') return '庄家静候玩家完成操作'
  if (phase === 'DEALER_TURN' && !holeRevealed) return '庄家即将揭开暗牌……'
  if (phase === 'DEALER_TURN') return '庄家思考是否抽牌……'
  if (phase === 'SETTLED') return '本局结束'
  return ''
}

export default function DealerArea() {
  const display = useGameStore((s) => s.display)
  const phase = useGameStore((s) => s.view?.phase)

  if (!display) return null
  const { dealer } = display
  const hint = dealerHint(phase, dealer.holeRevealed, dealer.status)
  const points = dealer.fullPoints ?? dealer.faceUpPoints
  const nearBust = dealer.fullPoints !== null && dealer.fullPoints > 21

  return (
    <section
      className={`dealer-area${dealer.status === 'BUSTED' ? ' dealer-bust' : ''}`}
      ref={(el) => registerAnchor('dealer', el)}
    >
      <div className="dealer-plate">
        <span className="dealer-name">庄 家</span>
        <span className="dealer-rule">DEALER</span>
      </div>
      <div className="dealer-cards">
        {dealer.cards.map((card, i) => (
          <PlayingCard
            key={`${i}-${card.suit ?? 'hidden'}`}
            card={card}
            from={{ x: -40, y: -170, rotate: 8 }}
            delay={i === 0 ? 0 : 0.05}
          />
        ))}
        {dealer.cards.length === 0 && <div className="card-placeholder" />}
      </div>
      <div className="dealer-info">
        <AnimatePresence mode="wait">
          {dealer.cards.length > 0 && (
            <motion.div
              key="points"
              className={`points-badge dealer-points${nearBust ? ' points-bust' : ''}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <span className="points-num">{points}</span>
              <span className="points-unit">点</span>
              {!dealer.holeRevealed && <span className="points-note">（明牌）</span>}
            </motion.div>
          )}
        </AnimatePresence>
        {dealer.status && (
          <motion.span
            key={dealer.status}
            className={`dealer-status status-${dealer.status.toLowerCase()}`}
            initial={{ scale: 1.6, opacity: 0, rotate: -6 }}
            animate={{ scale: 1, opacity: 1, rotate: -3 }}
            transition={{ type: 'spring', stiffness: 260, damping: 15 }}
          >
            {STATUS_LABELS[dealer.status] ?? dealer.status}
          </motion.span>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={hint}
            className="dealer-hint"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.85 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            {hint}
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  )
}
