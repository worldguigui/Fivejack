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
        <h1 className="start-title">五小龙</h1>
        <p className="start-sub">FIVE DRAGONS · 暗黑哥特赌场</p>
        <p className="start-desc">
          A=1/11、大小王=0/10、JQK=10。每抽一张牌，该组倍率 ×2；
          五张牌 ≤21 点触发五小龙 ×3；初始两张 21 点即 JACK，直接 ×4 收益；
          比点时点数大者胜，同点数牌少者胜。爆牌损失 底注×倍率。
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

        <div className="start-econ">底注固定 100 筹码 / 组 · 初始 5000 筹码</div>

        <button className="btn btn-start" disabled={starting} onClick={begin}>
          {starting ? '发牌中……' : '入 局'}
          <span className="btn-sub">DEAL ME IN</span>
        </button>

        <div className="start-rules-hint">
          规则细节见项目 README 与 docs/OPEN_QUESTIONS.md
        </div>
      </motion.div>
    </motion.div>
  )
}
