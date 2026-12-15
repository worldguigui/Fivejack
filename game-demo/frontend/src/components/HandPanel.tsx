import { AnimatePresence, motion } from 'framer-motion'
import PlayingCard from '../cards/PlayingCard'
import { tierOf } from '../game/pressure'
import SettleStamp, { resultStampOf } from './SettleStamp'
import { MultiplierBadge } from './pressure/MultiplierBadge'
import { useGameStore } from '../game/store'
import type { CardView, HandDisplay, HandSettlementView } from '../game/types'

const STATUS_LABELS: Record<string, string> = {
  PLAYING: '操作中',
  STAND: '待比点',
  BUST: '爆牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'JACK',
}

/** 飞入起点常量：引用稳定，配合 PlayingCard 的 memo 跳过未变化卡牌的重渲染。 */
const FROM_HAND = { x: 170, y: -240, rotate: -12 }

function HandCards({ cards }: { cards: CardView[] }) {
  const n = cards.length
  return (
    <div className="hand-cards">
      {cards.map((card, i) => {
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
            <PlayingCard card={card} from={FROM_HAND} fan={fanAngle} />
          </div>
        )
      })}
      {n === 0 && <div className="card-placeholder" />}
    </div>
  )
}

export interface HandCardPanelHand {
  id: string
  cards: CardView[]
  points: number
  multiplier: number | null
  status: string
  busted?: boolean | null
  result?: HandSettlementView | null
  fxSeq?: number
}

interface HandCardPanelProps {
  hand: HandCardPanelHand
  index: number
  selected: boolean
  operable: boolean
  hidden?: boolean
  onClick?: () => void
  anchorRef?: (el: HTMLElement | null) => void
  stampWithAmount?: boolean
  stampWithNote?: boolean
}

/**
 * 单组手牌面板（展示组件）：单人 HandPanel 与联机 own-hand 共用同一套版式
 * （组头 / 倍率与点数 / 扇形牌面 / 状态条 / 结算印章），保证两端观感一致。
 */
export function HandCardPanel({
  hand, index, selected, operable, hidden = false, onClick, anchorRef,
  stampWithAmount = true, stampWithNote = false,
}: HandCardPanelProps) {
  const tier = tierOf(hand.multiplier ?? 0)
  const busted = hand.busted === true || hand.status === 'BUST'
  const stamp = hand.result ? resultStampOf(hand.result, stampWithAmount) : null
  const ribbonStatus = hand.status !== 'PLAYING' || hand.busted
    ? (hand.status === 'PLAYING' ? 'BUST' : hand.status)
    : null

  return (
    <motion.article
      layout
      hidden={hidden}
      onClick={onClick}
      ref={anchorRef}
      className={[
        'hand-panel',
        `pressure-${tier}`,
        selected ? 'is-selected' : '',
        busted ? 'is-busted' : '',
        hand.status === 'FIVE_DRAGON' || hand.status === 'JACK' ? 'is-special' : '',
        hand.status === 'JACK' ? 'is-jack' : '',
        operable ? 'is-selectable' : 'is-viewable',
        hand.result ? `is-settled-${hand.result.outcome.toLowerCase()}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="hand-header">
        <span className="hand-name">第 {index + 1} 组</span>
        <span className="hand-bet">{hand.cards.length} 张</span>
      </header>

      <div className="hand-multiplier-row">
        <motion.div
          key={hand.fxSeq ?? hand.multiplier ?? 0}
          initial={{ scale: 1.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14 }}
        >
          <MultiplierBadge multiplier={hand.multiplier || null} tier={tier} />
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

      <HandCards cards={hand.cards} />

      <footer className="hand-footer">
        <AnimatePresence>
          {ribbonStatus && (
            <motion.span
              key={ribbonStatus}
              className={`status-ribbon ribbon-${ribbonStatus.toLowerCase()}${hand.status === 'PLAYING' ? ' ribbon-standing' : ''}`}
              initial={{ scale: 1.8, opacity: 0, rotate: -8 }}
              animate={{ scale: 1, opacity: 1, rotate: -4 }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 240, damping: 13 }}
            >
              {hand.status === 'PLAYING' ? '爆牌 · 可停牌' : (STATUS_LABELS[hand.status] ?? hand.status)}
            </motion.span>
          )}
        </AnimatePresence>
        {hand.result?.earlyComparison && !stamp && (
          <span className="early-tag">已提前比点</span>
        )}
      </footer>

      {/* 结算印章（单人与联机共用） */}
      <SettleStamp result={hand.result ?? null} withAmount={stampWithAmount} withNote={stampWithNote} />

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

export default function HandPanel({ hand, index }: { hand: HandDisplay; index: number }) {
  const selectedId = useGameStore((s) => s.selectedId)
  const phase = useGameStore((s) => s.view?.phase)

  // 所有手牌都可选中（§视觉状态系统：切换选中即切换全局环境；
  // 选中已结算手牌展示其最终结果反馈）。操作可行性仍由 ActionBar 按状态另行判断。
  const operable = hand.status === 'PLAYING' && phase === 'OPERATION'

  return (
    <HandCardPanel
      hand={hand}
      index={index}
      selected={selectedId === hand.id}
      operable={operable}
      hidden={selectedId !== hand.id}
      stampWithNote
    />
  )
}
