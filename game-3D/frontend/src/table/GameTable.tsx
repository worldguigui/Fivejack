import { useEffect, useRef, useState } from 'react'
import PlayingCard from '../cards/PlayingCard'
import type { CountdownView, DealerDisplay, GameView, HandView, PlayerView } from '../game/types'
import { ambientOfSelected, dealerOutcomeOf, selectedStateOf, tierOf } from '../game/pressure'
import { onGesture } from './rhythm'
import Scene, { type Seat } from './Scene'

const status = { PLAYING: '操作中', STAND: '已停牌', BUST: '爆牌', FIVE_DRAGON: '五小龙', JACK: 'JACK' }
const outcome = { WIN: '胜', LOSE: '负', PUSH: '平', JACK_WIN: 'JACK' }
const signed = (n: number) => (n > 0 ? '+' + n : String(n))
function label(h: HandView, dealer = false) {
  if (h.result) return outcome[dealer ? dealerOutcomeOf(h.result.outcome)! : h.result.outcome]
  return h.busted ? '爆牌' : status[h.status]
}
function Timer({ clock }: { clock: CountdownView }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const sec = Math.max(0, Math.ceil((clock.deadlineEpochMs - now) / 1000))
  return (
    <time className={sec < 10 ? 'urgent' : ''}>
      {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
    </time>
  )
}

interface TableProps {
  dealer: DealerDisplay
  dealerName: string
  dealerDelta?: number
  player?: PlayerView | null
  others?: PlayerView[]
  phase: GameView['phase']
  countdown: CountdownView | null
  balance: number
  busy: boolean
  selected: string | null
  select: (id: string) => void
  leave: () => void
  hit: () => void
  stand: () => void
  again: () => void
  step?: () => void
  candidates?: string[]
  compare?: (id: string) => void
  muted: boolean
  volume: number
  toggleMute: () => void
  setVolume: (v: number) => void
  roomId?: string
  connected?: boolean
}

export default function GameTable(props: TableProps) {
  const { dealer, player, others = [], phase, selected, select, busy, countdown, candidates = [] } = props
  const house = !player
  const [inspect, setInspect] = useState<string | null>(null)
  const [shown, setShown] = useState<Record<string, string>>({})
  useEffect(
    () =>
      onGesture(({ hand }) => {
        const owner = others.find((p) => p.hands.some((h) => h.id === hand))
        if (owner) setShown((last) => ({ ...last, [owner.id]: hand }))
      }),
    [others],
  )
  const inspecting = others.find((p) => p.id === inspect)
  const hands = player?.hands ?? others.flatMap((p) => p.hands)
  const current =
    hands.find((h) => h.id === selected) ??
    (house ? hands[0] : hands.find((h) => h.status === 'PLAYING')) ??
    hands[0]
  const index = hands.indexOf(current)
  const state = selectedStateOf(current && { ...current, cardCount: current.cards.length })
  if (house) state.outcome = dealerOutcomeOf(state.outcome)
  const settled = phase === 'SETTLED'
  const tier = Math.max(
    ambientOfSelected(state),
    phase === 'DEALER_TURN' ? Math.min(3, tierOf(dealer.multiplier)) : 0,
  )
  const actionable = house ? phase === 'DEALER_TURN' : phase === 'OPERATION' && current?.status === 'PLAYING'
  const active = actionable && !busy && !inspecting
  const canHit = active && (house || !current?.busted)
  const net = props.dealerDelta ?? hands.reduce((sum, h) => sum + (h.result?.playerDelta ?? 0), 0)
  const next = hands.find((h) => h.status === 'PLAYING')
  const activeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [index])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') setInspect(null)
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement || !active)
        return
      if (e.key.toLowerCase() === 'h' && canHit) props.hit()
      if (e.key.toLowerCase() === 's') props.stand()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, canHit, props.hit, props.stand])

  const dealerNote =
    (dealer.fullPoints === null ? dealer.cards.length + ' 张暗牌' : dealer.fullPoints + ' 点') +
    ' · ×' +
    dealer.multiplier +
    (dealer.status ? ' · ' + (status[dealer.status as keyof typeof status] ?? dealer.status) : '')
  const dealerSeat: Seat = { name: props.dealerName, ids: ['dealer'], cards: dealer.cards, note: dealerNote }
  const seats: Seat[] = others.map((p) => {
    const h =
      p.hands.find((h) => h.id === current?.id) ??
      p.hands.find((h) => h.id === shown[p.id]) ??
      p.hands.find((h) => h.status === 'PLAYING') ??
      p.hands[0]
    return {
      name: p.name,
      ids: p.hands.map((h) => h.id),
      cards: h?.cards ?? [],
      note: `${p.hands.indexOf(h) + 1}/${p.hands.length} · ${h ? label(h, house) : ''} ›`,
      inspect: () => setInspect(p.id),
    }
  })
  const dealerIndex = house ? 0 : Math.floor((others.length + 2) / 2)
  if (player)
    seats.unshift({
      name: player.name,
      ids: hands.map((h) => h.id),
      cards: current?.cards ?? [],
      result: current?.result,
    })
  seats.splice(dealerIndex, 0, dealerSeat)
  const selectedOwner = house ? others.find((p) => p.hands.includes(current)) : null
  const switchHand = (id: string) => {
    if (id !== selected) select(id)
  }
  return (
    <main className="game3d">
      <Scene seats={seats} house={dealerIndex} tier={tier} gold={state.fiveDragon || state.jack} />
      <header className="heads-up">
        <div>
          <button onClick={props.leave} aria-label="返回大厅">
            ‹ 大厅
          </button>
          <span className="table-title">
            五杰克 <small>{props.roomId ? '#' + props.roomId : '单人练习'}</small>
          </span>
        </div>
        <div className="phase">
          {props.connected === false
            ? '正在重连'
            : settled
              ? '本局结算'
              : phase === 'DEALER_TURN'
                ? '庄家回合'
                : house
                  ? '等待玩家'
                  : next
                    ? '玩家回合'
                    : '等待比点'}
          {!settled && countdown && <Timer key={countdown.deadlineEpochMs} clock={countdown} />}
        </div>
        <div>
          <span className="balance">◉ {props.balance.toLocaleString()}</span>
          <button onClick={props.toggleMute}>{props.muted ? '开音' : '静音'}</button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={props.volume}
            aria-label="音量"
            onChange={(e) => props.setVolume(+e.target.value)}
          />
        </div>
      </header>
      <footer className="console">
        <div className="hand-info" aria-live="polite">
          {house ? (
            <>
              <span>你是庄家</span>
              <b>{dealerNote}</b>
            </>
          ) : (
            current && (
              <>
                <span>第 {index + 1} 组</span>
                <strong>{current.visiblePoints} 点</strong>
                <b key={current.multiplier} className="multiple">
                  ×{current.multiplier ?? '?'}
                </b>
                {(current.busted || current.status !== 'PLAYING' || current.result) && (
                  <em className={current.result && current.result.playerDelta >= 0 ? 'gain' : undefined}>
                    {label(current)} {current.result && signed(current.result.playerDelta)}
                  </em>
                )}
              </>
            )
          )}
        </div>
        <div className="moves">
          {settled ? (
            <>
              <b className={net < 0 ? 'loss' : ''}>本局 {signed(net)}</b>
              <button className="primary" disabled={busy} onClick={props.again}>
                {props.roomId ? '重新匹配' : '再来一局'}
              </button>
            </>
          ) : (
            <>
              {actionable && (
                <>
                  <button className="primary" onClick={props.hit} disabled={!canHit}>
                    抽牌 <kbd>H</kbd>
                  </button>
                  <button onClick={props.stand} disabled={!active}>
                    停牌 <kbd>S</kbd>
                  </button>
                </>
              )}
              {house && current && candidates.includes(current.id) && (
                <button disabled={busy} onClick={() => props.compare?.(current.id)}>
                  比点
                </button>
              )}
              {!house && !actionable && phase === 'OPERATION' && next && (
                <button onClick={() => select(next.id)}>下一组</button>
              )}
              {phase === 'DEALER_TURN' && props.step && (
                <button disabled={busy} onClick={props.step}>
                  庄家走一步
                </button>
              )}
              {!actionable && !house && !next && phase === 'OPERATION' && <span>已完成操作</span>}
              {house && !actionable && (
                <span>{candidates.length ? '可比点 ' + candidates.length + ' 组' : '选择下方手牌查看'}</span>
              )}
            </>
          )}
        </div>
        {house && selectedOwner && (
          <div className="target">
            {selectedOwner.name} · 第 {selectedOwner.hands.indexOf(current) + 1} 组 · {current.visiblePoints}{' '}
            明点 · {label(current, true)}
          </div>
        )}
        <nav className="hand-strip" aria-label={house ? '玩家手牌' : '我的手牌'}>
          {hands.map((h, i) => {
            const owner = house ? others.find((p) => p.hands.includes(h)) : undefined
            return (
              <button
                key={h.id}
                aria-pressed={current === h}
                ref={current === h ? activeButton : undefined}
                className={h.busted ? 'busted' : ''}
                onClick={() => switchHand(h.id)}
                disabled={busy && !settled}
              >
                <span>
                  {owner ? owner.name + ' · ' + (owner.hands.indexOf(h) + 1) : '第 ' + (i + 1) + ' 组'}
                </span>
                <b>{h.visiblePoints}点</b>{' '}
                {candidates.includes(h.id)
                  ? '可比点'
                  : h.result
                    ? label(h, house) + (house ? '' : ' ' + signed(h.result.playerDelta))
                    : h.status === 'PLAYING' && !h.busted
                      ? h.multiplier === null
                        ? '—'
                        : '×' + h.multiplier
                      : label(h, house)}
              </button>
            )
          })}
        </nav>
      </footer>
      {inspecting && (
        <div className="inspect" onClick={() => setInspect(null)}>
          <section role="dialog" aria-label={inspecting.name + '的手牌'} onClick={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setInspect(null)}>
              关闭
            </button>
            <h2>{inspecting.name}</h2>
            {inspecting.hands.map((h, i) => (
              <div className="public-row" key={h.id}>
                <div>
                  第 {i + 1} 组<br />
                  {h.visiblePoints} 明点 · {label(h, house)} {h.multiplier !== null && ' ×' + h.multiplier}
                </div>
                <div className="public-cards">
                  {h.cards.map((c, k) => (
                    <PlayingCard key={k} card={c} from={{ x: 0, y: 0 }} />
                  ))}
                </div>
                {house && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      switchHand(h.id)
                      setInspect(null)
                    }}
                  >
                    选中
                  </button>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
    </main>
  )
}
