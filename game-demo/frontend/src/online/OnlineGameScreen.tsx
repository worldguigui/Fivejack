import { useEffect, useState } from 'react'
import PlayingCard from '../cards/PlayingCard'
import type { CardView, HandView, PlayerView } from '../game/types'
import { useOnlineStore } from './store'

const STATUS_TEXT: Record<string, string> = {
  ACTIVE: '操作中',
  STOOD: '已停牌',
  FIVE_DRAGON: '五小龙',
  JACK: '黑杰克',
  BUSTED: '爆牌',
}

const OUTCOME_TEXT: Record<string, string> = {
  JACK_WIN: '黑杰克 ×4',
  FIVE_DRAGON_WIN: '五小龙',
  WIN: '胜',
  LOSE: '负',
  PUSH: '平',
  BUST_LOSS: '爆牌',
}

function outcomeKind(outcome: string): 'win' | 'lose' | 'push' {
  if (outcome === 'WIN' || outcome === 'JACK_WIN' || outcome === 'FIVE_DRAGON_WIN') return 'win'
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

/** 本地倒计时（服务端只给截止时刻，前端自行滴答）。 */
function CountdownBar({ deadlineEpochMs }: { deadlineEpochMs: number }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, deadlineEpochMs - Date.now()))
  useEffect(() => {
    const t = window.setInterval(() => setRemaining(Math.max(0, deadlineEpochMs - Date.now())), 300)
    return () => window.clearInterval(t)
  }, [deadlineEpochMs])
  if (remaining <= 0) return <div className="prompt-line">已超时，自动停牌…</div>
  const pct = Math.min(100, (remaining / 90000) * 100)
  return (
    <div className="countdown-bar">
      <i style={{ width: `${pct}%` }} />
    </div>
  )
}

function OppCard({ p }: { p: PlayerView }) {
  return (
    <div className="opp-card">
      <div className="opp-name">{p.name}</div>
      <div className="opp-hands">
        {p.hands.map((h: HandView) => (
          <div key={h.id} className="opp-hand">
            <Cards cards={h.cards} w={30} />
            <span className="pts">
              {h.visiblePoints} 点 · {STATUS_TEXT[h.status] ?? h.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** 网络对局桌面：庄家区 + 对手一览 + 自己的手牌与操作 + 庄家决策条。 */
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
  const startRound = useOnlineStore((s) => s.startRound)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)

  if (!room || !game) return null
  const isHouseViewer = game.player === null
  const humanDealerName = room.seats.find((s) => s.uid === game.humanDealerId)?.nickname ?? null
  const isHumanDealer = game.humanDealerId === uid
  const opponents = (game.tablePlayers ?? []).filter((p) => p.id !== uid)
  const ownHands = game.player?.hands ?? []
  const myActiveHands = ownHands.filter((h) => h.status === 'ACTIVE')
  const phase = game.phase

  const prompt = isHouseViewer
    ? phase === 'DEALER_TURN'
      ? isHumanDealer
        ? '请选择庄家操作：抽牌 / 停牌（超时由系统接管）'
        : '庄家行动中…'
      : '等待玩家操作…'
    : phase === 'OPERATION'
      ? myActiveHands.length > 0
        ? '你的回合：对手牌执行 抽牌 / 停牌'
        : '已停牌，等待其他玩家与庄家…'
      : phase === 'DEALER_TURN'
        ? '庄家行动中…'
        : '本局结算完成'

  return (
    <div className="online-shell">
      <div className="game-shell">
      <div className="game-header">
        <span>
          <span className="phase-tag">
            {phase === 'OPERATION' ? '玩家操作' : phase === 'DEALER_TURN' ? '庄家回合' : '已结算'}
          </span>
          房间 {room.roomId} · 第 {room.round} 局
        </span>
        <span>
          {!connected && <span className="chip badge-off" style={{ marginRight: 8 }}>重连中…</span>}
          {!isHouseViewer && <span className="chip">{nickname} 筹码 {game.player?.balance ?? balance}</span>}
          <button className="btn-danger" onClick={leaveRoom}>退出房间</button>
        </span>
      </div>

      {/* 庄家区 */}
      <div className="dealer-zone">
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
                ? `${game.dealer.fullPoints ?? game.dealer.faceUpPoints} 点`
                : `${game.dealer.faceUpPoints} 点 + 暗牌`}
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

      {/* 对手一览（庄家视角下为全部玩家） */}
      {opponents.length > 0 && (
        <div className="opps">
          {opponents.map((p) => (
            <OppCard key={p.id} p={p} />
          ))}
        </div>
      )}

      {/* 自己的区域 */}
      {!isHouseViewer && (
        <div className="own-zone">
          <div className="prompt-line" style={{ marginBottom: 8 }}>{prompt}</div>
          {phase === 'OPERATION' && myActiveHands.length > 0 && game.countdown && (
            <div style={{ marginBottom: 10 }}>
              <CountdownBar deadlineEpochMs={game.countdown.deadlineEpochMs} />
            </div>
          )}
          <div className="own-hands">
            {ownHands.map((h) => (
              <div key={h.id} className={`own-hand${h.status === 'ACTIVE' && phase === 'OPERATION' ? ' active' : ''}`}>
                <div className="cards">
                  {h.cards.map((c, i) => (
                    <PlayingCard key={i} card={{ suit: c.suit, rank: c.rank, faceUp: c.faceUp }} />
                  ))}
                </div>
                <div className="hand-meta">
                  <span className="points-pill">{h.visiblePoints} 点</span>
                  <span>×{h.multiplier}</span>
                  <span>{STATUS_TEXT[h.status] ?? h.status}</span>
                  {h.result && (
                    <span className={`outcome-tag ${outcomeKind(h.result.outcome)}`}>
                      {OUTCOME_TEXT[h.result.outcome] ?? h.result.outcome} {h.result.netProfit > 0 ? '+' : ''}
                      {h.result.netProfit}
                    </span>
                  )}
                </div>
                {h.status === 'ACTIVE' && phase === 'OPERATION' && (
                  <div className="hand-actions">
                    <button className="btn-gold" onClick={() => hit(h.id)}>抽牌 HIT</button>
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
                    手牌 {h.id.split('-').pop()} · {h.visiblePoints} 点 ·{' '}
                    {OUTCOME_TEXT[h.result!.outcome] ?? h.result!.outcome}
                  </span>
                  <span className={`outcome-tag ${outcomeKind(h.result!.outcome)}`}>
                    {h.result!.netProfit > 0 ? '+' : ''}{h.result!.netProfit}
                  </span>
                </div>
              ))}
            {isHouseViewer && (
              <div className="line">
                <span>本局庄家镜像战绩</span>
                <span className="points-pill">可在个人战绩页查看</span>
              </div>
            )}
          </div>
          <div className="online-row" style={{ marginTop: 12 }}>
            {room.hostUid === uid && <button className="btn-gold" onClick={startRound}>再来一局</button>}
            <button className="btn-ghost" onClick={leaveRoom}>离开房间</button>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
