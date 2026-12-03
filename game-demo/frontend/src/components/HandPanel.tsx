import { AnimatePresence, motion } from 'framer-motion'
import PlayingCard from '../cards/PlayingCard'
import { registerAnchor } from '../effects/anchors'
import { tierOf } from '../game/pressure'
import { handJackSwordVisible } from '../game/jackVisibility'
import { PressureVignette } from './pressure/PressureVignette'
import { MultiplierBadge } from './pressure/MultiplierBadge'
import { HandOmen } from './pressure/HandOmen'
import { SettleVeil } from './pressure/SettleVeil'
import { JackSword } from './jack/JackSword'
import { useGameStore } from '../game/store'
import type { HandDisplay, HandSettlementView } from '../game/types'

const STATUS_LABELS: Record<string, string> = {
  PLAYING: '操作中',
  STAND: '待比点',
  BUST: '爆 牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'J A C K',
}

function resultStamp(result: HandSettlementView): { text: string; cls: string } | null {
  switch (result.outcome) {
    case 'WIN':
      return { text: `胜 +${result.playerDelta}`, cls: 'stamp-win' }
    case 'JACK_WIN':
      return { text: `JACK +${result.playerDelta}`, cls: 'stamp-jack' }
    case 'LOSE':
      return { text: `负 ${result.playerDelta}`, cls: 'stamp-lose' }
    case 'PUSH':
      return { text: '平局', cls: 'stamp-push' }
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
  const roundKey = useGameStore((s) => s.view?.gameId ?? '')

  const tier = tierOf(hand.multiplier)
  const selected = selectedId === hand.id
  // 所有手牌都可选中（§视觉状态系统：切换选中即切换全局环境；
  // 选中已结算手牌展示其最终结果反馈）。操作可行性仍由 ActionBar 按状态另行判断。
  const operable = hand.status === 'PLAYING' && phase === 'OPERATION'
  const stamp = hand.result ? resultStamp(hand.result) : null
  const ribbonStatus = hand.status !== 'PLAYING' || hand.busted
    ? (hand.status === 'PLAYING' ? 'BUST' : hand.status)
    : null
  // Jack 圣剑：练习模式查看者恒为该组拥有者（§可见性规则统一走 jackVisibility）
  const showJackSword = handJackSwordVisible({
    status: hand.status,
    viewerIsOwner: true,
    settled: hand.settled,
  })

  return (
    <motion.article
      layout
      className={[
        'hand-panel',
        `pressure-${tier}`,
        selected ? 'is-selected' : '',
        hand.status === 'BUST' || hand.busted ? 'is-busted' : '',
        hand.status === 'FIVE_DRAGON' || hand.status === 'JACK' ? 'is-special' : '',
        hand.status === 'JACK' ? 'is-jack' : '',
        operable ? 'is-selectable' : 'is-viewable',
        hand.result ? `is-settled-${hand.result.outcome.toLowerCase()}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => select(hand.id)}
      ref={(el) => registerAnchor(hand.id, el)}
    >
      {/* 倍率压迫暗角（层级越高越强，只影响本组区域；统一视觉组件） */}
      <PressureVignette />
      {/* 局部危险装饰：血丝/血红眼睛/荆棘/圣辉随倍率逐级显现（上层，单机与联机共用） */}
      <HandOmen tier={tier} />
      {/* Jack 亮银圣剑（判定成立即常驻；可见性与生命周期统一管理） */}
      {showJackSword && <JackSword roundKey={roundKey} />}
      {/* 结算状态层：胜负反馈（胜利恢复/失败血迹/平局法阵停滞） */}
      {hand.result && <SettleVeil outcome={hand.result.outcome} />}

      <header className="hand-header">
        <span className="hand-name">第 {index + 1} 组</span>
        <span className="hand-bet">{hand.cards.length} 张</span>
      </header>

      <div className="hand-multiplier-row">
        <motion.div
          key={hand.fxSeq}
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

      <HandCards hand={hand} />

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
