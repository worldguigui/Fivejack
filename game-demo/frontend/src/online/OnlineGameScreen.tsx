import { useEffect, useState } from 'react'
import PlayingCard, { CardDefsHost } from '../cards/PlayingCard'
import EffectsCanvas from '../effects/EffectsCanvas'
import { registerAnchor } from '../effects/anchors'
import { AudioManager } from '../audio/AudioManager'
import { tierOf, tierForKnownCards, ambientOfSelected, selectedStateOf, dealerOutcomeOf, type SelectedHandState } from '../game/pressure'
import { handJackSwordVisible, dealerJackSwordVisible } from '../game/jackVisibility'
import { AmbientPressure } from '../components/pressure/AmbientPressure'
import { HandOmen } from '../components/pressure/HandOmen'
import { JackSword } from '../components/jack/JackSword'
import { HandNav, type HandNavItem } from '../components/HandNav'
import { HandWorkspace } from '../components/HandWorkspace'
import { HandEffectStage } from '../components/HandEffectStage'
import { HandCardPanel } from '../components/HandPanel'
import { useCardWidth } from '../hooks/useCardWidth'
import SettleStamp from '../components/SettleStamp'
import TopBar from '../components/TopBar'
import { TableBackdrop } from '../components/backdrop/TableBackdrop'
import type { CardView, HandView, PlayerView } from '../game/types'
import { syncAudioSettings, useOnlineStore } from './store'

const STATUS_TEXT: Record<string, string> = {
  PLAYING: '操作中',
  STAND: '已停牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'JACK',
  BUST: '爆牌',
}

const OUTCOME_TEXT: Record<string, string> = {
  JACK_WIN: 'JACK',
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
        <PlayingCard key={i} card={c} />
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
  if (remaining <= 0) return <div className="countdown-bar"><i style={{ width: 0 }} /></div>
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

/**
 * 他人手牌。特效为**常驻手牌特效**（§视觉状态系统：不依赖选中）：
 * 未结算手牌按公开张数推导层级（§5.6 不泄露爆牌/五小龙），已结算手牌按公开倍率。
 * 庄家观察者（dealerView）的结算文案/颜色按**庄家视角**显示——玩家胜即庄家负。
 */
function OppCard({
  p, onCompare, canCompare, selectedId, onSelect, dealerView, roundKey,
}: {
  p: PlayerView
  onCompare?: (handId: string) => void
  canCompare?: boolean
  selectedId: string | null
  onSelect?: (handId: string) => void
  dealerView?: boolean
  roundKey: string
}) {
  return (
    <div className="opp-card">
      <div className="opp-name">{p.name}</div>
      <div className="opp-hands">
        {p.hands.map((h: HandView) => {
          // 常驻手牌特效层级：未结算用公开张数推导（不泄露隐藏信息），已结算倍率公开
          const tier = h.settled ? tierOf(h.multiplier ?? 0) : tierForKnownCards(h.cards.length)
          // 庄家视角翻转结算文案（玩家胜 = 庄家负，盈亏对称相反）；标签只报结果，不带盈亏金额
          const myOutcome = dealerView ? dealerOutcomeOf(h.result?.outcome ?? null) : h.result?.outcome ?? null
          // 结算后的常驻特效处理（观察者视角）：庄家输掉的手牌保留深色压迫（§14.2），
          // 庄家获胜/平局以及非对手方观察者 → 特效恢复平静（危险已解除，结果由标签表达）
          const settledCls = !h.result
            ? ''
            : dealerView && myOutcome === 'LOSE' ? '' : 'settled-calm'
          // 庄家视角的结算印章：对手手牌是庄家唯一的结算反馈面（玩家胜 = 庄家负，文案翻转）；
          // 玩家观察者只看轻量标签，小面板不重复盖章
          const dealerStamp = dealerView && h.result
            ? { ...h.result, outcome: dealerOutcomeOf(h.result.outcome) ?? h.result.outcome }
            : null
          // 他人玩家 Jack：发牌后立即结算 → 全场公开，各手牌组独立显示（§可见性表）
          const showJackSword = handJackSwordVisible({
            status: h.status,
            viewerIsOwner: false,
            settled: h.settled,
          })
          // 庄家视角下被选中的手牌由手牌特效舞台统一呈现，本卡片不再重复叠特效/注册锚点
          const activeSelected = selectedId === h.id && !!onSelect
          return (
            <div
              key={h.id}
              className={[
                'opp-hand',
                `opp-pressure-${tier}`,
                h.result ? 'opp-settled' : '',
                settledCls,
                onSelect ? 'opp-selectable' : '',
                selectedId === h.id ? 'is-selected' : '',
              ].filter(Boolean).join(' ')}
              onClick={onSelect ? () => { AudioManager.play('click'); onSelect(h.id) } : undefined}
              ref={activeSelected ? undefined : (el) => registerAnchor(h.id, el)}
            >
              {/* 常驻手牌特效（不选中也显示）：血丝/眼睛/荆棘/金色仪式随该组层级渐显 */}
              {!activeSelected && <HandOmen tier={tier} />}
              {!activeSelected && showJackSword && <JackSword roundKey={roundKey} />}
              {/* 牌面行作为印章的定位基准（面板会被拉伸变宽，对面板居中会悬在空白处） */}
              <div className="opp-cards">
                <Cards cards={h.cards} w={30} />
                {/* 庄家视角结算印章（盖在牌上；文案按庄家视角翻转，只报结果不带金额） */}
                {dealerStamp && <SettleStamp result={dealerStamp} withAmount={false} />}
              </div>
              <span className="pts">{handStatusText(h)}</span>
              {canCompare && !h.settled && h.status !== 'PLAYING' && onCompare && (
                <button
                  className="btn-ghost"
                  style={{ marginLeft: 6, fontSize: 12 }}
                  onClick={(e) => { e.stopPropagation(); AudioManager.play('click'); onSelect?.(h.id); onCompare(h.id) }}
                >
                  比点
                </button>
              )}
              {/* 庄家视角已有印章表达结果，不再重复显示红绿胜负标签 */}
              {h.result && !dealerView && (
                <span className={`outcome-tag ${outcomeKind(myOutcome ?? '')}`} style={{ marginLeft: 6 }}>
                  {OUTCOME_TEXT[myOutcome ?? ''] ?? myOutcome}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 网络对局桌面：庄家区 + 对手一览 + 自己的手牌与操作 + 庄家决策/比点操作。
    渲染源为 display（新局发牌回放期间滞后于权威快照），逻辑判断用权威快照同源字段。 */
export default function OnlineGameScreen() {
  const room = useOnlineStore((s) => s.room)
  const game = useOnlineStore((s) => s.display ?? s.game)
  const replaying = useOnlineStore((s) => s.replaying)
  const uid = useOnlineStore((s) => s.uid)
  const balance = useOnlineStore((s) => s.balance)
  const selectedHandId = useOnlineStore((s) => s.selectedHandId)
  const selectHand = useOnlineStore((s) => s.selectHand)
  const hit = useOnlineStore((s) => s.hit)
  const stand = useOnlineStore((s) => s.stand)
  const dealerChoose = useOnlineStore((s) => s.dealerChoose)
  const dealerCompare = useOnlineStore((s) => s.dealerCompare)
  const rematch = useOnlineStore((s) => s.rematch)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)
  const [muted, setMuted] = useState(() => localStorage.getItem('fd-muted') === '1')
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('fd-volume') ?? '0.7'))
  /** 竖屏抽屉菜单开合；桌面由 CSS 常驻显示。 */
  const [drawerOpen, setDrawerOpen] = useState(false)
  const cardW = useCardWidth()

  // 进入对局页即把持久化的静音/音量灌入音频引擎（与练习模式 startGame 一致），
  // 保证按钮显示与真实播放状态始终一致——hum 可能在此前已由快照触发。
  useEffect(() => {
    syncAudioSettings()
  }, [])

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    localStorage.setItem('fd-muted', next ? '1' : '0')
    AudioManager.init()
    AudioManager.setMuted(next)
  }

  const changeVolume = (v: number) => {
    setVolume(v)
    localStorage.setItem('fd-volume', String(v))
    AudioManager.init()
    AudioManager.setVolume(v)
  }

  const isHouseViewer = game?.player === null
  const ownHands = game?.player?.hands ?? []
  const phase = game?.phase

  // 玩家视角：选中为空或指向已不存在的手牌（新局重置）时，默认选中第一组可操作手牌；
  // 用户显式选中的其他手牌（含已结算）不会被抢占——展示其当前状态/结果反馈。
  useEffect(() => {
    if (!game || isHouseViewer || game.phase !== 'OPERATION') return
    const hands = game.player?.hands ?? []
    const active = hands.filter((h) => h.status === 'PLAYING')
    if (active.length === 0) return
    if (selectedHandId && hands.some((h) => h.id === selectedHandId)) return
    selectHand(active[0].id)
  }, [game?.gameId, phase, selectedHandId, selectHand, isHouseViewer, game])

  if (!room || !game) return null

  const humanDealerName = room.seats.find((s) => s.uid === game.humanDealerId)?.nickname ?? null
  const isHumanDealer = game.humanDealerId === uid
  const opponents = (game.tablePlayers ?? []).filter((p) => p.id !== uid)
  const myActiveHands = ownHands.filter((h) => h.status === 'PLAYING')
  const candidates = isHumanDealer ? (game.compareCandidates ?? []) : []

  // ---- 选中手牌视觉状态（§视觉状态系统：全局环境唯一数据源） ----
  // 玩家选自己的手牌；人类庄选桌上任意玩家手牌。状态字段全部来自服务端快照；
  // 庄家选中他人手牌时结果按庄家视角翻转（玩家胜 = 庄家负 → 环境保留深色压迫）。
  let selected: SelectedHandState = selectedStateOf(undefined)
  if (selectedHandId) {
    const own = ownHands.find((h) => h.id === selectedHandId)
    if (own) {
      selected = selectedStateOf({ ...own, cardCount: own.cards.length })
    } else {
      for (const p of opponents) {
        const h = p.hands.find((x) => x.id === selectedHandId)
        if (h) {
          const st = selectedStateOf({ ...h, cardCount: h.cards.length })
          selected = isHumanDealer && st.settled
            ? { ...st, outcome: dealerOutcomeOf(st.outcome) }
            : st
          break
        }
      }
    }
  }
  const ambient = ambientOfSelected(selected)

  // 自己的手牌导航：数值全部取自服务端下发的本人视图（倍率/爆牌标记仅本人可见），
  // 菜单只做展示，不推导任何隐藏信息。
  const ownNavItems: HandNavItem[] = ownHands.map((h, i) => ({
    id: h.id,
    label: `第 ${i + 1} 组`,
    pointsText: `${h.visiblePoints} 点`,
    multiplierText: `×${h.multiplier ?? '?'}`,
    statusText: h.busted && h.status === 'PLAYING' ? '爆牌 · 可停牌' : (STATUS_TEXT[h.status] ?? h.status),
    tier: tierOf(h.multiplier ?? 0),
    selected: h.id === selectedHandId,
    settled: h.settled,
    outcome: h.result?.outcome,
  }))
  const ownSelected = ownHands.find((h) => h.id === selectedHandId) ?? ownHands[0]

  return (
    <div className="online-shell has-backdrop">
      {/* 牌面共享 SVG 资源定义（渐变/滤镜/图案全文档只挂一份） */}
      <CardDefsHost />
      {/* 牌桌背景（四层：材质/血迹/宗教装饰/烟雾；单人联机共用，随全局压迫等级变化） */}
      <TableBackdrop ambient={ambient} seed={game.gameId} />
      <EffectsCanvas />
      <AmbientPressure level={ambient} />
      <div className="game-shell">
        <TopBar
          phase={phase}
          balance={isHouseViewer ? (game.dealer.accountBalance ?? balance) : (game.player?.balance ?? balance)}
          muted={muted}
          volume={volume}
          onToggleMute={toggleMute}
          onVolumeChange={changeVolume}
        />
        <button
          className="ui-drawer-toggle"
          aria-label={drawerOpen ? '收起菜单' : '展开菜单'}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          {drawerOpen ? '✕' : '☰'}
        </button>
        {drawerOpen && (
          <button className="ui-drawer-backdrop" aria-label="收起菜单" onClick={() => setDrawerOpen(false)} />
        )}
        <div className="ui-shell">
          <aside className={`ui-sidebar${drawerOpen ? ' is-open' : ''}`}>
            {!isHouseViewer && ownNavItems.length > 0 && (
              <HandNav
                items={ownNavItems}
                onSelect={(id) => { AudioManager.play('click'); selectHand(id); setDrawerOpen(false) }}
              />
            )}
            {isHouseViewer && (
              <div className="ui-side-viewer">庄家视角 · 选择玩家手牌查看</div>
            )}
            <button className="ui-side-back" onClick={leaveRoom}>← 返回大厅</button>
          </aside>
          <main className="ui-main">
            <HandWorkspace>
              {/* 庄家手牌展示区：位于特效舞台之外，不受手牌特效影响 */}
              <div className="ui-main-inner ui-main-top">
                <div className="ui-crumb">对局<span>/</span>手牌</div>

                {/* 庄家区：标题（右侧倒计时）+ 庄家手牌，锚点与特效判定保持不变 */}
                <section className="ui-block">
                  <div className="ui-section-head">
                    <h2 className="ui-section-title">
                      庄家手牌
                      {humanDealerName && <span className="ui-section-meta">庄家：{humanDealerName}</span>}
                    </h2>
                    <div className="dealer-side">
                      {!isHouseViewer && phase === 'OPERATION' && myActiveHands.length > 0 && game.countdown && (
                        <CountdownBar deadlineEpochMs={game.countdown.deadlineEpochMs} durationMs={game.countdown.durationMs} />
                      )}
                    </div>
                  </div>
                  <div
                    className={[
                      'dealer-zone',
                      game.dealer.status === 'FIVE_DRAGON' ? 'is-five-dragon' : '',
                      game.dealer.status === 'JACK' ? 'is-jack' : '',
                    ].filter(Boolean).join(' ')}
                    ref={(el) => registerAnchor('dealer', el)}
                  >
                    {game.dealer.status === 'FIVE_DRAGON' && <HandOmen tier={5} />}
                    {dealerJackSwordVisible(game.dealer.status, isHumanDealer, game.dealer.holeRevealed) && (
                      <JackSword roundKey={game.gameId} />
                    )}
                    <div className="dealer-cards">
                      {game.dealer.cards.map((c, i) => (
                        <PlayingCard key={i} card={c} />
                      ))}
                    </div>
                    <div className="dealer-info">
                      <div>
                        <span className="points-pill">
                          {game.dealer.holeRevealed
                            ? `${game.dealer.fullPoints ?? game.dealer.faceUpPoints} 点 ×${game.dealer.multiplier}`
                            : `暗牌 ×${game.dealer.cardCount} · 倍率 ×${game.dealer.multiplier}`}
                        </span>
                        {game.dealer.status && (
                          <span className="points-pill" style={{ marginLeft: 6 }}>{STATUS_TEXT[game.dealer.status] ?? game.dealer.status}</span>
                        )}
                      </div>
                    </div>
                    {isHumanDealer && phase === 'DEALER_TURN' && (
                      <div className="dealer-actions">
                        <button className="btn-gold" disabled={replaying} onClick={() => dealerChoose('HIT')}>抽牌 HIT</button>
                        <button className="btn-ghost" disabled={replaying} onClick={() => dealerChoose('STAND')}>停牌 STAND</button>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              {/* 手牌特效舞台：占据除左侧菜单与庄家展示区外的主内容区域 */}
              <HandEffectStage
                handId={selected.handId}
                tier={selected.tier}
                special={selected.fiveDragon || selected.jack}
                jack={selected.jack}
                busted={selected.busted}
                settled={selected.settled}
                outcome={selected.outcome}
                roundKey={game.gameId}
                viewerIsOwner={!isHouseViewer}
              >
                <div className="ui-main-inner ui-main-stage">
                  {/* 自己的手牌：标题 + 手牌，面板保持挂载、仅隐藏未选中项 */}
                  {!isHouseViewer && ownSelected && (
                    <section className="ui-block">
                      <div className="ui-section-head">
                        <h1 className="ui-section-title">第 {ownHands.indexOf(ownSelected) + 1} 组</h1>
                      </div>
                      <div className="own-hands" style={{ ['--card-w' as string]: `${cardW}px` }}>
                        {ownHands.map((h, i) => {
                          const operable = h.status === 'PLAYING' && phase === 'OPERATION'
                          return (
                            <div key={h.id} hidden={selectedHandId !== h.id} className="own-hand-slot">
                              <HandCardPanel
                                hand={{
                                  id: h.id,
                                  cards: h.cards,
                                  points: h.visiblePoints,
                                  multiplier: h.multiplier,
                                  status: h.status,
                                  busted: h.busted,
                                  result: h.result,
                                }}
                                index={i}
                                selected={selectedHandId === h.id}
                                operable={operable}
                                onClick={() => { AudioManager.play('click'); selectHand(h.id) }}
                                stampWithAmount={false}
                              />
                              {operable && (
                                <div className="own-hand-actions">
                                  <button
                                    className="btn btn-hit"
                                    disabled={replaying || !!h.busted}
                                    onClick={() => { selectHand(h.id); hit(h.id) }}
                                  >
                                    抽牌
                                  </button>
                                  <button
                                    className="btn btn-stand"
                                    disabled={replaying}
                                    onClick={() => { selectHand(h.id); stand(h.id) }}
                                  >
                                    停牌
                                  </button>
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {/* 庄家视角：玩家手牌标题（沿用原分组标题逻辑） */}
                  {isHouseViewer && (
                    <section className="ui-block">
                      <div className="ui-section-head">
                        <h1 className="ui-section-title">{selectedHandId ? '玩家手牌' : '对局'}</h1>
                      </div>
                    </section>
                  )}

                  {/* 对手一览：权限过滤与庄家视角文案完全沿用 */}
                  {opponents.length > 0 && (
                    <div className="opps">
                      {opponents.map((p) => (
                        <OppCard
                          key={p.id}
                          p={p}
                          canCompare={candidates.length > 0 && !replaying}
                          onCompare={dealerCompare}
                          selectedId={isHumanDealer ? selectedHandId : null}
                          onSelect={isHumanDealer ? selectHand : undefined}
                          dealerView={isHumanDealer}
                          roundKey={game.gameId}
                        />
                      ))}
                    </div>
                  )}

                  {/* 结算面板 */}
                  {phase === 'SETTLED' && room.status === 'SETTLED' && (
                    <div className="settle-summary">
                      {!isHouseViewer &&
                        ownHands.filter((h) => h.result).map((h) => (
                          <div key={h.id} className="line">
                            <span>
                              第 {ownHands.indexOf(h) + 1} 组 · {h.visiblePoints} 点 · {OUTCOME_TEXT[h.result!.outcome] ?? h.result!.outcome}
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
                      <div className="online-row">
                        <button className="btn-gold" onClick={rematch}>再来一局（重新匹配）</button>
                        <button className="btn-ghost" onClick={leaveRoom}>回到大厅</button>
                      </div>
                    </div>
                  )}
                </div>
              </HandEffectStage>
            </HandWorkspace>
          </main>
        </div>
      </div>
    </div>
  )
}
