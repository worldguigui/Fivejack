import { useEffect, useState } from 'react'
import PlayingCard from '../cards/PlayingCard'
import EffectsCanvas from '../effects/EffectsCanvas'
import { registerAnchor } from '../effects/anchors'
import { AudioManager } from '../audio/AudioManager'
import { tierOf, tierForKnownCards, ambientLevel, type RiskHand } from '../game/pressure'
import { AmbientPressure } from '../components/pressure/AmbientPressure'
import { PressureVignette } from '../components/pressure/PressureVignette'
import { MultiplierBadge } from '../components/pressure/MultiplierBadge'
import { HandOmen } from '../components/pressure/HandOmen'
import { SettleVeil } from '../components/pressure/SettleVeil'
import { TableBackdrop } from '../components/backdrop/TableBackdrop'
import type { CardView, HandView, PlayerView } from '../game/types'
import { useOnlineStore } from './store'

const STATUS_TEXT: Record<string, string> = {
  PLAYING: '操作中',
  STAND: '已停牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'Jack',
  BUST: '爆牌',
}

const OUTCOME_TEXT: Record<string, string> = {
  JACK_WIN: 'Jack +400',
  WIN: '胜',
  LOSE: '负',
  PUSH: '平',
}

function outcomeKind(outcome: string): 'win' | 'lose' | 'push' {
  if (outcome === 'WIN' || outcome === 'JACK_WIN') return 'win'
  if (outcome === 'PUSH') return 'push'
  return 'lose'
}

function Cards({ cards, w }: { cards: CardView[]; w: number }) {
  return (
    <div className="mini-cards" style={{ ['--mc-w' as string]: `${w}px` }}>
      {cards.map((c, i) => (
        <PlayingCard key={i} card={{ suit: c.suit, rank: c.rank, faceUp: c.faceUp }} />
      ))}
    </div>
  )
}

/** 本地倒计时（服务端只给截止时刻与窗口时长，前端自行滴答）。 */
function CountdownBar({ deadlineEpochMs, durationMs }: { deadlineEpochMs: number; durationMs: number }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, deadlineEpochMs - Date.now()))
  useEffect(() => {
    const t = window.setInterval(() => setRemaining(Math.max(0, deadlineEpochMs - Date.now())), 300)
    return () => window.clearInterval(t)
  }, [deadlineEpochMs])
  if (remaining <= 0) return <div className="prompt-line">已超时，自动停牌…</div>
  const pct = Math.min(100, (remaining / Math.max(durationMs, 1)) * 100)
  return (
    <div className="countdown-bar">
      <i style={{ width: `${pct}%` }} />
    </div>
  )
}

/** 他人手牌状态行（爆牌/五小龙已由服务端脱敏为 STAND，这里如实展示）。 */
function handStatusText(h: HandView): string {
  const mult = h.multiplier === null ? '' : ` · ×${h.multiplier}`
  return `${h.visiblePoints} 点 · ${STATUS_TEXT[h.status] ?? h.status}${mult}`
}

/** 他人手牌的轻量危险提示素材（血红眼睛，§5.6——仅一只、随公开等级渐显）。 */
const OPP_OMEN_IMG = `${import.meta.env.BASE_URL}assets/血红眼睛-小.webp`

function OppCard({ p, onCompare, canCompare }: { p: PlayerView; onCompare?: (handId: string) => void; canCompare?: boolean }) {
  return (
    <div className="opp-card">
      <div className="opp-name">{p.name}</div>
      <div className="opp-hands">
        {p.hands.map((h: HandView) => (
          <div
            key={h.id}
            className={`opp-hand opp-pressure-${tierForKnownCards(h.cards.length)}${h.result ? ' opp-settled' : ''}`}
            ref={(el) => registerAnchor(h.id, el)}
          >
            {/* 他人手牌：仅公开张数推导的轻量危险提示（§5.6——不与高倍率手牌共用局部特效） */}
            <div
              className={`opp-omen opp-omen-${tierForKnownCards(h.cards.length)}`}
              style={{ backgroundImage: `url("${OPP_OMEN_IMG}")` }}
              aria-hidden="true"
            />
            <Cards cards={h.cards} w={30} />
            <span className="pts">{handStatusText(h)}</span>
            {canCompare && !h.settled && h.status !== 'PLAYING' && onCompare && (
              <button className="btn-ghost" style={{ marginLeft: 6, fontSize: 12 }} onClick={() => onCompare(h.id)}>
                比点
              </button>
            )}
            {h.result && (
              <span className={`outcome-tag ${outcomeKind(h.result.outcome)}`} style={{ marginLeft: 6 }}>
                {OUTCOME_TEXT[h.result.outcome] ?? h.result.outcome} {h.result.playerDelta > 0 ? '+' : ''}
                {h.result.playerDelta}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 网络对局桌面：庄家区 + 对手一览 + 自己的手牌与操作 + 庄家决策/比点操作。 */
export default function OnlineGameScreen() {
  const room = useOnlineStore((s) => s.room)
  const game = useOnlineStore((s) => s.game)
  const uid = useOnlineStore((s) => s.uid)
  const nickname = useOnlineStore((s) => s.nickname)
  const balance = useOnlineStore((s) => s.balance)
  const connected = useOnlineStore((s) => s.connected)
  const hit = useOnlineStore((s) => s.hit)
  const stand = useOnlineStore((s) => s.stand)
  const dealerChoose = useOnlineStore((s) => s.dealerChoose)
  const dealerCompare = useOnlineStore((s) => s.dealerCompare)
  const rematch = useOnlineStore((s) => s.rematch)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)
  const [muted, setMuted] = useState(() => localStorage.getItem('fd-muted') === '1')

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    localStorage.setItem('fd-muted', next ? '1' : '0')
    AudioManager.init()
    AudioManager.setMuted(next)
  }

  // 全局环境层聚合：整个对局所有玩家（含自己）的未结算手牌；已结算不再影响环境。
  // 他人的隐藏倍率（5 张未结算）按公开卡数推导层级，不区分爆牌/五小龙（无泄露）。
  if (!room || !game) return null
  const riskHands: RiskHand[] = []
  for (const p of game.tablePlayers ?? []) {
    for (const h of p.hands) {
      riskHands.push({
        multiplier: p.id === uid ? h.multiplier : null,
        settled: h.settled,
        cardCount: h.cards.length,
        tier: p.id === uid ? undefined : tierForKnownCards(h.cards.length),
      })
    }
  }
  const ambient = ambientLevel(riskHands)
  const isHouseViewer = game.player === null
  const humanDealerName = room.seats.find((s) => s.uid === game.humanDealerId)?.nickname ?? null
  const isHumanDealer = game.humanDealerId === uid
  const opponents = (game.tablePlayers ?? []).filter((p) => p.id !== uid)
  const ownHands = game.player?.hands ?? []
  const myActiveHands = ownHands.filter((h) => h.status === 'PLAYING')
  const phase = game.phase
  const candidates = isHumanDealer ? (game.compareCandidates ?? []) : []

  const prompt = isHouseViewer
    ? phase === 'DEALER_TURN'
      ? isHumanDealer
        ? '庄家回合：抽牌 / 停牌 / 提前比点（超时由系统接管）'
        : '庄家行动中…'
      : phase === 'OPERATION'
        ? isHumanDealer && candidates.length > 0
          ? '玩家操作中：可对已停牌的手牌提前比点'
          : '等待玩家操作…'
        : phase === 'SETTLED'
          ? '本局结算完成'
          : ''
    : phase === 'OPERATION'
      ? myActiveHands.length > 0
        ? '你的回合：对手牌执行 抽牌 / 停牌'
        : '已停牌，等待其他玩家与庄家…'
      : phase === 'DEALER_TURN'
        ? '庄家行动中…'
        : '本局结算完成'

  return (
    <div className="online-shell has-backdrop">
      {/* 牌桌背景（四层：材质/血迹/宗教装饰/烟雾；单人联机共用，随全局压迫等级变化） */}
      <TableBackdrop ambient={ambient} seed={game.gameId} />
      <EffectsCanvas />
      <AmbientPressure level={ambient} />
      <div className="game-shell">
      <div className="game-header">
        <span>
          <span className="phase-tag">
            {phase === 'OPERATION' ? '玩家操作' : phase === 'DEALER_TURN' ? '庄家回合' : '已结算'}
          </span>
          房间 {room.roomId} · 第 {room.round} 局 · 牌堆余 {game.deckRemaining}
        </span>
        <span>
          {!connected && <span className="chip badge-off" style={{ marginRight: 8 }}>重连中…</span>}
          <button
            className={`chip${muted ? ' badge-off' : ''}`}
            style={{ marginRight: 8, cursor: 'pointer' }}
            onClick={toggleMute}
            title={muted ? '开启声音' : '静音'}
          >
            {muted ? '♪ 静音' : '♪ 声音'}
          </button>
          {!isHouseViewer && <span className="chip">{nickname} 筹码 {game.player?.balance ?? balance}</span>}
          {isHumanDealer && <span className="chip">庄家本局 {game.dealer.roundDelta > 0 ? '+' : ''}{game.dealer.roundDelta}</span>}
          <button className="btn-danger" onClick={leaveRoom}>退出房间</button>
        </span>
      </div>

      {/* 庄家区 */}
      <div className="dealer-zone" ref={(el) => registerAnchor('dealer', el)}>
        <div className="dealer-cards">
          {game.dealer.cards.map((c, i) => (
            <PlayingCard key={i} card={{ suit: c.suit, rank: c.rank, faceUp: c.faceUp }} />
          ))}
        </div>
        <div className="dealer-info">
          <div>{humanDealerName ? `庄家：${humanDealerName}` : '系统庄'}</div>
          <div style={{ marginTop: 6 }}>
            <span className="points-pill">
              {game.dealer.holeRevealed
                ? `${game.dealer.fullPoints ?? game.dealer.faceUpPoints} 点 ×${game.dealer.multiplier}`
                : `暗牌 ×${game.dealer.cardCount} · 倍率 ×${game.dealer.multiplier}`}
            </span>
            {game.dealer.status && (
              <span className="points-pill" style={{ marginLeft: 6 }}>{game.dealer.status}</span>
            )}
          </div>
        </div>
        {isHumanDealer && phase === 'DEALER_TURN' && (
          <div className="own-hand active" style={{ marginLeft: 'auto' }}>
            <div className="hand-meta">庄家决策（你的暗牌已翻开）</div>
            <div className="hand-actions">
              <button className="btn-gold" onClick={() => dealerChoose('HIT')}>抽牌 HIT</button>
              <button className="btn-ghost" onClick={() => dealerChoose('STAND')}>停牌 STAND</button>
            </div>
          </div>
        )}
      </div>

      {/* 对手一览（庄家视角下为全部玩家）；人类庄可对已结束操作的手牌提前比点 */}
      {opponents.length > 0 && (
        <div className="opps">
          {opponents.map((p) => (
            <OppCard key={p.id} p={p} canCompare={candidates.length > 0} onCompare={dealerCompare} />
          ))}
        </div>
      )}

      {/* 自己的区域 */}
      {!isHouseViewer && (
        <div className="own-zone">
          <div className="prompt-line" style={{ marginBottom: 8 }}>{prompt}</div>
          {phase === 'OPERATION' && myActiveHands.length > 0 && game.countdown && (
            <div style={{ marginBottom: 10 }}>
              <CountdownBar deadlineEpochMs={game.countdown.deadlineEpochMs} durationMs={game.countdown.durationMs} />
            </div>
          )}
          <div className="own-hands">
            {ownHands.map((h) => (
              <div
                key={h.id}
                className={`own-hand pressure-${tierOf(h.multiplier ?? 0)}${h.status === 'BUST' || h.busted ? ' is-bust' : ''}${h.status === 'PLAYING' && phase === 'OPERATION' ? ' active' : ''}${h.result ? ` is-settled-${h.result.outcome.toLowerCase()}` : ''}`}
                ref={(el) => registerAnchor(h.id, el)}
              >
                <PressureVignette />
                <HandOmen tier={tierOf(h.multiplier ?? 0)} />
                {h.result && <SettleVeil outcome={h.result.outcome} />}
                <div className="cards">
                  {h.cards.map((c, i) => (
                    <PlayingCard key={i} card={{ suit: c.suit, rank: c.rank, faceUp: c.faceUp }} />
                  ))}
                </div>
                <div className="hand-meta">
                  <span className="points-pill">{h.visiblePoints} 点</span>
                  <MultiplierBadge multiplier={h.multiplier} tier={tierOf(h.multiplier ?? 0)} compact />
                  {/* 爆牌但未停牌：操作状态仍是 PLAYING，凭本人可见的 busted 标记如实提示 */}
                  <span>{h.busted && h.status === 'PLAYING' ? '爆牌 · 可停牌' : (STATUS_TEXT[h.status] ?? h.status)}</span>
                  {h.result && (
                    <span className={`outcome-tag ${outcomeKind(h.result.outcome)}`}>
                      {OUTCOME_TEXT[h.result.outcome] ?? h.result.outcome} {h.result.playerDelta > 0 ? '+' : ''}
                      {h.result.playerDelta}
                    </span>
                  )}
                </div>
                {h.status === 'PLAYING' && phase === 'OPERATION' && (
                  <div className="hand-actions">
                    <button className="btn-gold" disabled={!!h.busted} onClick={() => hit(h.id)}>抽牌 HIT</button>
                    <button className="btn-ghost" onClick={() => stand(h.id)}>停牌 STAND</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 结算面板 */}
      {phase === 'SETTLED' && room.status === 'SETTLED' && (
        <div className="own-zone">
          <div className="settle-summary">
            {!isHouseViewer &&
              ownHands.filter((h) => h.result).map((h) => (
                <div key={h.id} className="line">
                  <span>
                    手牌 {h.id.split('-').pop()} · {h.visiblePoints} 点 · ×{h.result!.playerMultiplier}×庄{h.result!.dealerMultiplier} ·{' '}
                    {OUTCOME_TEXT[h.result!.outcome] ?? h.result!.outcome}
                  </span>
                  <span className={`outcome-tag ${outcomeKind(h.result!.outcome)}`}>
                    {h.result!.playerDelta > 0 ? '+' : ''}{h.result!.playerDelta}
                  </span>
                </div>
              ))}
            {isHouseViewer && (
              <div className="line">
                <span>本局庄家盈亏</span>
                <span className="points-pill">{game.dealer.roundDelta > 0 ? '+' : ''}{game.dealer.roundDelta}</span>
              </div>
            )}
          </div>
          {/* 结束页统一：庄家与玩家同一组按钮；「再来一局」= 重新快速匹配，不在原房间重开 */}
          <div className="online-row" style={{ marginTop: 12 }}>
            <button className="btn-gold" onClick={rematch}>再来一局（重新匹配）</button>
            <button className="btn-ghost" onClick={leaveRoom}>回到大厅</button>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
