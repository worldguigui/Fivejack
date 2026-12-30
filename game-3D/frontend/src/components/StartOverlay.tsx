import { useState } from 'react'
import { motion } from 'framer-motion'
import { useGameStore } from '../game/store'

/** 开局面板：选择手牌组数（2~14）与操作时长。 */
export default function StartOverlay({ onExit }: { onExit: () => void }) {
  const startGame = useGameStore((s) => s.startGame)
  const [handCount, setHandCount] = useState(4)
  const [seconds, setSeconds] = useState(90)
  const [starting, setStarting] = useState(false)

  const begin = () => {
    setStarting(true)
    void startGame({ handCount, operationSeconds: seconds }).finally(() => setStarting(false))
  }

  return (
    <motion.div
      className="overlay-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        className="start-panel"
        initial={{ scale: 0.92, y: 30, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.95, y: 20, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 220, damping: 22 }}
      >
        <button className="close" disabled={starting} onClick={onExit}>返回大厅</button>
        <h1 className="start-title">单人练习</h1>
        <p className="start-sub">玩法介绍</p>
        <div className="start-desc">
          <p>A=1或11、大小王=0或10、JQK=10，玩家和庄家通过比点决定胜负。</p>
          <p>在手牌点数不超过21点的情况下，点数大者胜，同点数牌少者胜。</p>
          <p>赢家拿走 底注 × 你的倍率 × 庄家倍率 的筹码。</p>
          <p>特殊牌型-五小龙：五张牌且点数 ≤21 点，倍率×12；</p>
          <p>特殊牌型-Jack：初始两张 21 点，直接获得 400 筹码；</p>
          <p>每组手牌从第三张牌开始，每抽一张牌，该组倍率 ×2。</p>
        </div>

        <div className="start-field">
          <label>手牌组数 <b>{handCount}</b> 组</label>
          <div className="hand-count-picker">
            {Array.from({ length: 13 }, (_, i) => i + 2).map((n) => (
              <button
                key={n}
                className={`count-chip${n === handCount ? ' is-active' : ''}`}
                onClick={() => setHandCount(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="start-field">
          <label>操作时长 <b>{seconds}</b> 秒</label>
          <div className="seconds-picker">
            {[30, 60, 90, 120].map((s) => (
              <button
                key={s}
                className={`count-chip${s === seconds ? ' is-active' : ''}`}
                onClick={() => setSeconds(s)}
              >
                {s}s
              </button>
            ))}
          </div>
        </div>

        <div className="start-econ">底注 100 筹码，玩家初始有 5000 筹码</div>

        <button className="btn-start" disabled={starting} onClick={begin}>
          {starting ? '发牌中……' : '开始游戏'}
        </button>
      </motion.div>
    </motion.div>
  )
}
