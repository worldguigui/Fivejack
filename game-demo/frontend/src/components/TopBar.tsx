import { useGameStore } from '../game/store'

const PHASE_LABELS: Record<string, string> = {
  OPERATION: '玩家操作',
  DEALER_TURN: '庄家回合',
  SETTLED: '结算',
}

export default function TopBar() {
  const view = useGameStore((s) => s.view)
  const balance = useGameStore((s) => s.display?.balance)
  const muted = useGameStore((s) => s.muted)
  const volume = useGameStore((s) => s.volume)
  const toggleMute = useGameStore((s) => s.toggleMute)
  const setVolume = useGameStore((s) => s.setVolume)

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-medallion">五</span>
        <div className="brand-text">
          <span className="brand-title">五小龙</span>
          <span className="brand-sub">FIVE DRAGONS</span>
        </div>
      </div>
      <div className="topbar-center">
        {view && (
          <span className={`phase-badge phase-${view.phase.toLowerCase()}`}>
            {PHASE_LABELS[view.phase] ?? view.phase}
          </span>
        )}
      </div>
      <div className="topbar-right">
        {balance !== undefined && (
          <div className="balance-chip" title="筹码余额">
            <span className="chip-icon">◈</span>
            <span className="chip-num">{balance.toLocaleString()}</span>
          </div>
        )}
        <div className="sound-ctl">
          <button
            className={`icon-btn${muted ? ' is-muted' : ''}`}
            onClick={toggleMute}
            title={muted ? '开启声音' : '静音'}
          >
            ♪
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="volume-slider"
            title="音量"
          />
        </div>
      </div>
    </header>
  )
}
