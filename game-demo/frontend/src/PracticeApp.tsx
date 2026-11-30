import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import EffectsCanvas from './effects/EffectsCanvas'
import TopBar from './components/TopBar'
import DealerArea from './components/DealerArea'
import HandPanel from './components/HandPanel'
import ActionBar from './components/ActionBar'
import EventTicker from './components/EventTicker'
import Countdown from './components/Countdown'
import StartOverlay from './components/StartOverlay'
import SettlementBanner from './components/SettlementBanner'
import { useGameLoop } from './hooks/useGameLoop'
import { useGameStore } from './game/store'

/**
 * 自适应卡宽：根据手牌组数与视口尺寸计算，保证所有面板
 * （含多行换行）完整放入可视区域，牌面不重叠到无法辨认。
 */
function useCardWidth(handCount: number): number {
  const [width, setWidth] = useState(96)
  useLayoutEffect(() => {
    const compute = () => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const availW = vw - 56
      // 顶栏 + 庄家区 + 底部操作区的固定占用
      const availH = Math.max(200, vh - 428)
      const perRow = Math.max(1, Math.floor(availW / 170))
      const rows = Math.max(1, Math.ceil(handCount / perRow))
      let cardW = handCount <= 3 ? 104 : handCount <= 5 ? 96 : handCount <= 7 ? 84 : handCount <= 10 ? 72 : 60
      // 多行时按可用高度收缩：面板高 ≈ cardW * 1.4 + 112
      const maxByHeight = (availH / rows - 112) / 1.4
      cardW = Math.max(50, Math.min(cardW, maxByHeight))
      // 单行超宽时横向收缩（>8 组横向滚动兜底）
      if (handCount > 10) {
        cardW = Math.min(cardW, Math.max(50, (availW / handCount) - 34))
      }
      setWidth(Math.round(cardW))
    }
    compute()
    window.addEventListener('resize', compute)
    return () => window.removeEventListener('resize', compute)
  }, [handCount])
  return width
}

function HandsZone() {
  const display = useGameStore((s) => s.display)
  const cardW = useCardWidth(display?.hands.length ?? 0)
  if (!display) return null
  const n = display.hands.length
  return (
    <section
      className={`hands-zone${n > 12 ? ' is-scroll' : ''}`}
      style={{ ['--card-w' as string]: `${cardW}px` }}
    >
      {display.hands.map((hand, i) => (
        <HandPanel key={hand.id} hand={hand} index={i} />
      ))}
    </section>
  )
}

/** 练习模式（单人，原样保留的并行栈；ADR-0001）。 */
export default function PracticeApp({ onExit }: { onExit: () => void }) {
  const view = useGameStore((s) => s.view)
  const hit = useGameStore((s) => s.hit)
  const stand = useGameStore((s) => s.stand)
  const [shaking, setShaking] = useState(false)

  useGameLoop()

  // 全局震屏（由特效层按需触发）
  useEffect(() => {
    let timer: number | undefined
    const onShake = () => {
      setShaking(false)
      requestAnimationFrame(() => setShaking(true))
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setShaking(false), 450)
    }
    window.addEventListener('fd-shake', onShake)
    return () => {
      window.removeEventListener('fd-shake', onShake)
      window.clearTimeout(timer)
    }
  }, [])

  // 键盘快捷键：H 抽牌 / S 停牌
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'h' || e.key === 'H') void hit()
      if (e.key === 's' || e.key === 'S') void stand()
    },
    [hit, stand],
  )
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])

  return (
    <div className={`app${shaking ? ' is-shaking' : ''}`}>
      <EffectsCanvas />
      <button className="btn-ghost practice-back" onClick={onExit}>← 返回大厅</button>
      <div className="table-felt">
        <TopBar />
        <div className="dealer-row">
          <DealerArea />
          <div className="dealer-side">
            <Countdown />
          </div>
        </div>
        <HandsZone />
        <div className="table-bottom">
          <EventTicker />
          <ActionBar />
        </div>
        <SettlementBanner />
      </div>
      <AnimatePresence>{!view && <StartOverlay />}</AnimatePresence>
    </div>
  )
}
