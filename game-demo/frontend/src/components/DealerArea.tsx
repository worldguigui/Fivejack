import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import PlayingCard from '../cards/PlayingCard'
import { registerAnchor } from '../effects/anchors'
import { dealerJackSwordVisible } from '../game/jackVisibility'
import { useGameStore } from '../game/store'
import { HandOmen } from './pressure/HandOmen'
import { JackSword } from './jack/JackSword'

const STATUS_LABELS: Record<string, string> = {
  STAND: '停牌',
  BUST: '爆牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'JACK',
}

/** 飞入起点常量：引用稳定，配合 PlayingCard 的 memo 跳过未变化卡牌的重渲染。 */
const FROM_DEALER = { x: -40, y: -170, rotate: 8 }

function dealerHint(phase: string | undefined, holeRevealed: boolean, status: string | null): string {
  if (status === 'BUST') return '庄家爆牌'
  if (status === 'FIVE_DRAGON') return '庄家组成五小龙'
  if (status === 'JACK') return '庄家 JACK！'
  if (status === 'STAND') return '庄家已停牌'
  if (phase === 'OPERATION') return '等待玩家操作'
  if (phase === 'DEALER_TURN' && !holeRevealed) return '庄家即将揭开暗牌……'
  if (phase === 'DEALER_TURN') return '庄家思考是否抽牌……'
  if (phase === 'SETTLED') return '本局结束'
  return ''
}

export default function DealerArea() {
  const display = useGameStore((s) => s.display)
  const phase = useGameStore((s) => s.view?.phase)
  const roundKey = useGameStore((s) => s.view?.gameId ?? '')

  if (!display) return null
  const { dealer } = display
  const hint = dealerHint(phase, dealer.holeRevealed, dealer.status)
  const points = dealer.fullPoints ?? dealer.faceUpPoints
  const nearBust = dealer.fullPoints !== null && dealer.fullPoints > 21
  // 练习模式查看者是玩家：庄家暗牌阶段不显示圣剑，正式明牌后才显示（§可见性表）
  const showJackSword = dealerJackSwordVisible(dealer.status, false, dealer.holeRevealed)

  return (
    <section
      className={[
        'dealer-area',
        dealer.status === 'BUST' ? 'dealer-bust' : '',
        dealer.status === 'FIVE_DRAGON' ? 'is-five-dragon' : '',
        dealer.status === 'JACK' ? 'is-jack' : '',
      ].filter(Boolean).join(' ')}
      ref={(el) => registerAnchor('dealer', el)}
    >
      {/* 庄家五小龙：与玩家五小龙相同的常驻特效（圣辉/法阵/王冠/月相，§14.2） */}
      {dealer.status === 'FIVE_DRAGON' && <HandOmen tier={5} />}
      {/* 庄家 Jack 亮银圣剑：玩家视角在正式明牌事件后出现（暗牌阶段不可见，§可见性表） */}
      {showJackSword && <JackSword roundKey={roundKey} />}
      <div className="dealer-plate">
        <span className="dealer-name">庄 家</span>
        <span className="dealer-rule">DEALER</span>
      </div>
      <div className="dealer-cards">
        {dealer.cards.map((card, i) => (
          <PlayingCard
            key={`${i}-${card.suit ?? 'hidden'}`}
            card={card}
            from={FROM_DEALER}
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
