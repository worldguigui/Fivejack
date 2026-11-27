import { AnimatePresence, motion } from 'framer-motion'
import PlayingCard from '../cards/PlayingCard'
import { registerAnchor } from '../effects/anchors'
import { tierOf } from '../game/pressure'
import { useGameStore } from '../game/store'
import type { HandDisplay, HandSettlementView } from '../game/types'

const STATUS_LABELS: Record<string, string> = {
  STOOD: '待比点',
  BUSTED: '爆 牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'J A C K',
}

function resultStamp(result: HandSettlementView): { text: string; cls: string } | null {
  switch (result.outcome) {
    case 'WIN':
      return { text: `胜 +${result.netProfit}`, cls: 'stamp-win' }
    case 'FIVE_DRAGON_WIN':
      return { text: `五小龙 +${result.netProfit}`, cls: 'stamp-dragon' }
    case 'JACK_WIN':
      return { text: `JACK +${result.netProfit}`, cls: 'stamp-jack' }
    case 'LOSE':
      return { text: `负 ${result.netProfit}`, cls: 'stamp-lose' }
    case 'BUST_LOSS':
      return { text: `爆牌 ${result.netProfit}`, cls: 'stamp-lose' }
    case 'PUSH':
      return { text: '退款', cls: 'stamp-push' }
    default:
      return null
  }
}

function HandCards({ hand }: { hand: HandDisplay }) {
  const n = hand.cards.length
  return (
    <div className="hand-cards">
      {hand.cards.map((card, i) => {
        const fanAngle = (i - (n - 1) / 2) * 5
        return (
          <div
            key={i}
            className="card-slot"
            style={{
              transform: `rotate(${fanAngle}deg) translateY(${Math.abs(fanAngle) * 1.1}px)`,
              marginLeft: i > 0 && n > 4 ? '-14%' : 0,
              zIndex: i,
            }}
          >
            <PlayingCard card={card} from={{ x: 170, y: -240, rotate: -12 }} />
          </div>
        )
      })}
      {n === 0 && <div className="card-placeholder" />}
    </div>
  )
}

export default function HandPanel({ hand, index }: { hand: HandDisplay; index: number }) {
  const selectedId = useGameStore((s) => s.selectedId)
  const select = useGameStore((s) => s.select)
  const phase = useGameStore((s) => s.view?.phase)

  const tier = tierOf(hand.multiplier)
  const selected = selectedId === hand.id
  const selectable = hand.status === 'ACTIVE' && phase === 'OPERATION'
  const stamp = hand.result ? resultStamp(hand.result) : null

  return (
    <motion.article
      layout
      className={[
        'hand-panel',
        `pressure-${tier}`,
        selected ? 'is-selected' : '',
        hand.status === 'BUSTED' ? 'is-busted' : '',
        hand.status === 'FIVE_DRAGON' || hand.status === 'JACK' ? 'is-special' : '',
        selectable ? 'is-selectable' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => selectable && select(hand.id)}
      ref={(el) => registerAnchor(hand.id, el)}
    >
      {/* 倍率压迫暗角（层级越高越强，只影响本组区域） */}
      <div className="pressure-vignette" aria-hidden="true" />

      <header className="hand-header">
        <span className="hand-name">第 {index + 1} 组</span>
        <span className="hand-bet">底注 {hand.bet}</span>
      </header>

      <div className="hand-multiplier-row">
        <motion.div
          key={hand.fxSeq}
          className={`multiplier-badge mult-tier-${tier}`}
          initial={{ scale: 1.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14 }}
        >
          ×{hand.multiplier}
        </motion.div>
        {hand.points > 0 && (
          <motion.div
            key={hand.points}
            className={`points-badge${hand.points > 21 ? ' points-bust' : ''}${hand.status === 'FIVE_DRAGON' ? ' points-dragon' : ''}`}
            initial={{ scale: 1.35 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 280, damping: 16 }}
          >
            <span className="points-num">{hand.points}</span>
            <span className="points-unit">点</span>
            <span className="points-cards">· {hand.cards.length} 张</span>
          </motion.div>
        )}
      </div>

      <HandCards hand={hand} />

      <footer className="hand-footer">
        <AnimatePresence>
          {hand.status !== 'ACTIVE' && (
            <motion.span
              key={hand.status}
              className={`status-ribbon ribbon-${hand.status.toLowerCase()}`}
              initial={{ scale: 1.8, opacity: 0, rotate: -8 }}
              animate={{ scale: 1, opacity: 1, rotate: -4 }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 240, damping: 13 }}
            >
              {STATUS_LABELS[hand.status] ?? hand.status}
            </motion.span>
          )}
        </AnimatePresence>
        {hand.result?.earlyComparison && !stamp && (
          <span className="early-tag">已提前比点</span>
        )}
      </footer>

      <AnimatePresence>
        {stamp && (
          <motion.div
            key={stamp.text}
            className={`result-stamp ${stamp.cls}`}
            initial={{ scale: 2.4, opacity: 0, rotate: -14 }}
            animate={{ scale: 1, opacity: 1, rotate: -8 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 12 }}
          >
            {stamp.text}
            {hand.result && <span className="stamp-note">{hand.result.note}</span>}
          </motion.div>
        )}
      </AnimatePresence>

      {selected && (
        <motion.div
          layoutId="selection-ring"
          className="selection-ring"
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
        />
      )}
    </motion.article>
  )
}
