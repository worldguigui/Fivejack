import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../game/store'

/** 第三轮操作倒计时（服务端为权威时钟，本地仅做平滑插值）。 */
export default function Countdown() {
  const deadline = useGameStore((s) => s.view?.countdown?.deadlineEpochMs)
  const [remaining, setRemaining] = useState(0)
  const [total, setTotal] = useState(90)
  const lastDeadline = useRef<number | null>(null)

  useEffect(() => {
    if (!deadline) return
    // 新一轮倒计时出现时，重新捕获总时长
    if (lastDeadline.current !== deadline) {
      lastDeadline.current = deadline
      setTotal(Math.max(1, Math.round((deadline - Date.now()) / 1000)))
    }
    const tick = () => setRemaining(Math.max(0, deadline - Date.now()))
    tick()
    const t = setInterval(tick, 200)
    return () => clearInterval(t)
  }, [deadline])

  if (!deadline) return null
  const seconds = Math.ceil(remaining / 1000)
  const ratio = Math.max(0, Math.min(1, remaining / (total * 1000)))
  const urgent = seconds <= 15
  const R = 26
  const C = 2 * Math.PI * R

  return (
    <div className={`countdown${urgent ? ' is-urgent' : ''}`} title="操作剩余时间">
      <svg viewBox="0 0 64 64" className="countdown-ring">
        <circle cx={32} cy={32} r={R} className="ring-track" />
        <circle
          cx={32}
          cy={32}
          r={R}
          className="ring-progress"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - ratio)}
        />
      </svg>
      <span className="countdown-num">{seconds}</span>
    </div>
  )
}
