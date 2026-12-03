import { useState } from 'react'
import { motion } from 'framer-motion'
import { useGameStore } from '../game/store'

/** 开局面板：选择手牌组数（2~14）与操作时长。 */
export default function StartOverlay() {
  const startGame = useGameStore((s) => s.startGame)
  const [handCount, setHandCount] = useState(4)
  const [seconds, setSeconds] = useState(90)
  const [starting, setStarting] = useState(false)

  const begin = () => {
    setStarting(true)
    void startGame({ handCount, operationSeconds: seconds })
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
        <div className="panel-ornament" aria-hidden="true">✦</div>
        <h1 className="start-title">五杰克</h1>
        <p className="start-sub">规则介绍</p>
        <p className="start-desc">
          A=1/11、大小王=0/10、JQK=10，玩家和庄家通过比点决定胜负。
          在手牌点数不超过21点的情况下，点数大者胜，同点数牌少者胜，胜者获得 底注×倍率 的筹码。
          特殊牌型-五小龙：五张牌且点数 ≤21 点，倍率×3；特殊牌型-Jack：初始两张 21 点，直接获得 ×4 收益；
          每抽一张牌，该组倍率 ×2；
        </p>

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
          <span className="btn-sub">START</span>
        </button>
      </motion.div>
    </motion.div>
  )
}
