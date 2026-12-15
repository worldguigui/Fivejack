const PHASE_LABELS: Record<string, string> = {
  OPERATION: '玩家操作',
  DEALER_TURN: '庄家回合',
  SETTLED: '结算',
}

interface TopBarProps {
  phase?: string
  balance?: number
  muted: boolean
  volume: number
  onToggleMute: () => void
  onVolumeChange: (v: number) => void
}

/** 全局顶栏：品牌 / 阶段状态 / 筹码 / 音量控制，单人与联机共用。 */
export default function TopBar({
  phase, balance, muted, volume, onToggleMute, onVolumeChange,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-text">
          <span className="brand-title">五杰克</span>
          <span className="brand-sub">FIVE JACK</span>
        </div>
      </div>
      <div className="topbar-center">
        {phase && (
          <span className={`phase-badge phase-${phase.toLowerCase()}`}>
            {PHASE_LABELS[phase] ?? phase}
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
            onClick={onToggleMute}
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
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="volume-slider"
            title="音量"
          />
        </div>
      </div>
    </header>
  )
}
