import { useEffect, useState } from 'react'
import PlayingCard, { CardDefsHost } from '../cards/PlayingCard'
import EffectsCanvas from '../effects/EffectsCanvas'
import { registerAnchor } from '../effects/anchors'
import { AudioManager } from '../audio/AudioManager'
import { tierOf, tierForKnownCards, ambientOfSelected, selectedStateOf, dealerOutcomeOf, type SelectedHandState } from '../game/pressure'
import { handJackSwordVisible, dealerJackSwordVisible } from '../game/jackVisibility'
import { AmbientPressure } from '../components/pressure/AmbientPressure'
import { MultiplierBadge } from '../components/pressure/MultiplierBadge'
import { HandOmen } from '../components/pressure/HandOmen'
import { JackSword } from '../components/jack/JackSword'
import { HandNav, type HandNavItem } from '../components/HandNav'
import { HandWorkspace } from '../components/HandWorkspace'
import SettleStamp from '../components/SettleStamp'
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
              ref={(el) => registerAnchor(h.id, el)}
            >
              {/* 常驻手牌特效（不选中也显示）：血丝/眼睛/荆棘/金色仪式随该组层级渐显 */}
              <HandOmen tier={tier} />
              {showJackSword && <JackSword roundKey={roundKey} />}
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
  const nickname = useOnlineStore((s) => s.nickname)
  const balance = useOnlineStore((s) => s.balance)
  const connected = useOnlineStore((s) => s.connected)
  const selectedHandId = useOnlineStore((s) => s.selectedHandId)
  const selectHand = useOnlineStore((s) => s.selectHand)
  const hit = useOnlineStore((s) => s.hit)
  const stand = useOnlineStore((s) => s.stand)
  const dealerChoose = useOnlineStore((s) => s.dealerChoose)
  const dealerCompare = useOnlineStore((s) => s.dealerCompare)
  const rematch = useOnlineStore((s) => s.rematch)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)
  const [muted, setMuted] = useState(() => localStorage.getItem('fd-muted') === '1')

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

  const prompt = replaying
    ? '发牌中……'
    : isHouseViewer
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
        ? '你的回合：抽牌或停牌'
        : '已停牌，等待其他玩家与庄家…'
      : phase === 'DEALER_TURN'
        ? '庄家行动中…'
        : '本局结算完成'

  return (
    <div className="online-shell has-backdrop">
      {/* 牌面共享 SVG 资源定义（渐变/滤镜/图案全文档只挂一份） */}
      <CardDefsHost />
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
          {/* 庄家视角：账号余额快照（服务端 game.view 权威值）+ 本局净变化 */}
          {isHouseViewer && (
            <>
              <span className="chip">筹码 {game.dealer.accountBalance ?? balance}</span>
              <span className="chip">庄家本局 {game.dealer.roundDelta > 0 ? '+' : ''}{game.dealer.roundDelta}</span>
            </>
          )}
          <button className="btn-danger" onClick={leaveRoom}>退出房间</button>
        </span>
      </div>

      {/* 庄家区：五小龙（与玩家相同的特效包）/ Jack（亮银圣剑，公开牌型） */}
      <div
        className={[
          'dealer-zone',
          game.dealer.status === 'FIVE_DRAGON' ? 'is-five-dragon' : '',
          game.dealer.status === 'JACK' ? 'is-jack' : '',
        ].filter(Boolean).join(' ')}
        ref={(el) => registerAnchor('dealer', el)}
      >
        {game.dealer.status === 'FIVE_DRAGON' && <HandOmen tier={5} />}
        {/* 庄家 Jack 圣剑（§可见性表）：人类庄暗牌阶段即可见（自己的暗牌自己可见）；
            玩家端在正式明牌后才可见——服务端暗牌阶段不下发 JACK 状态，
            这里再做一层 holeRevealed 纵深防御，绝不提前渲染 */}
        {dealerJackSwordVisible(game.dealer.status, isHumanDealer, game.dealer.holeRevealed) && (
          <JackSword roundKey={game.gameId} />
        )}
        <div className="dealer-cards">
          {game.dealer.cards.map((c, i) => (
            <PlayingCard key={i} card={c} />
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
              <span className="points-pill" style={{ marginLeft: 6 }}>{STATUS_TEXT[game.dealer.status] ?? game.dealer.status}</span>
            )}
          </div>
        </div>
        {isHumanDealer && phase === 'DEALER_TURN' && (
          <div className="own-hand active" style={{ marginLeft: 'auto' }}>
            <div className="hand-meta">庄家决策（你的暗牌已翻开）</div>
            <div className="hand-actions">
              <button className="btn-gold" disabled={replaying} onClick={() => dealerChoose('HIT')}>抽牌 HIT</button>
              <button className="btn-ghost" disabled={replaying} onClick={() => dealerChoose('STAND')}>停牌 STAND</button>
            </div>
          </div>
        )}
      </div>

      {/* 对手一览（庄家视角下为全部玩家）；人类庄可对已结束操作的手牌提前比点。
          人类庄点击玩家手牌即选中它——全局环境跟随所选玩家手牌的倍率/结果（§视觉状态系统）；
          庄家观察者的结算文案按庄家视角显示 */}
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

      {/* 自己的区域：菜单导航 + 单组内容工作区 */}
      {!isHouseViewer && ownSelected && (
        <div className="own-zone">
          <div className="prompt-line" style={{ marginBottom: 8 }}>{prompt}</div>
          {phase === 'OPERATION' && myActiveHands.length > 0 && game.countdown && (
            <div style={{ marginBottom: 10 }}>
              <CountdownBar deadlineEpochMs={game.countdown.deadlineEpochMs} durationMs={game.countdown.durationMs} />
            </div>
          )}
          <div className="hand-workbench">
            <HandNav
              items={ownNavItems}
              onSelect={(id) => { AudioManager.play('click'); selectHand(id) }}
            />
            <HandWorkspace
              handId={ownSelected.id}
              tier={tierOf(ownSelected.multiplier ?? 0)}
              status={ownSelected.status}
              settled={ownSelected.settled}
              busted={ownSelected.busted === true || ownSelected.status === 'BUST'}
              special={ownSelected.status === 'FIVE_DRAGON' || ownSelected.status === 'JACK'}
              outcome={ownSelected.result?.outcome}
              roundKey={game.gameId}
            >
              <div className="own-hands">
                {ownHands.map((h) => (
                  <div
                    key={h.id}
                    // 面板保持挂载、仅隐藏未选中项：切换菜单不重置手牌数据与动画
                    hidden={selectedHandId !== h.id}
                    className={[
                      'own-hand',
                      `pressure-${tierOf(h.multiplier ?? 0)}`,
                      h.status === 'BUST' || h.busted ? 'is-bust' : '',
                      h.status === 'JACK' ? 'is-jack' : '',
                      h.status === 'PLAYING' && phase === 'OPERATION' ? 'active' : '',
                      h.result ? `is-settled-${h.result.outcome.toLowerCase()}` : '',
                      'own-selectable',
                      selectedHandId === h.id ? 'is-selected' : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => { AudioManager.play('click'); selectHand(h.id) }}
                    ref={(el) => registerAnchor(h.id, el)}
                  >
                    <div className="cards">
                      {h.cards.map((c, i) => (
                        <PlayingCard key={i} card={c} />
                      ))}
                    </div>
                    <div className="hand-meta">
                      <span className="points-pill">{h.visiblePoints} 点</span>
                      <MultiplierBadge multiplier={h.multiplier} tier={tierOf(h.multiplier ?? 0)} compact />
                      {/* 爆牌但未停牌：操作状态仍是 PLAYING，凭本人可见的 busted 标记如实提示 */}
                      <span>{h.busted && h.status === 'PLAYING' ? '爆牌 · 可停牌' : (STATUS_TEXT[h.status] ?? h.status)}</span>
                    </div>
                    {h.status === 'PLAYING' && phase === 'OPERATION' && (
                      <div className="hand-actions">
                        {/* 操作即选中：全局环境跟随正在操作的那组手牌；开局发牌回放期间禁用 */}
                        <button className="btn-gold" disabled={replaying || !!h.busted}
                          onClick={(e) => { e.stopPropagation(); selectHand(h.id); hit(h.id) }}>抽牌 HIT</button>
                        <button className="btn-ghost" disabled={replaying}
                          onClick={(e) => { e.stopPropagation(); selectHand(h.id); stand(h.id) }}>停牌 STAND</button>
                      </div>
                    )}
                    {/* 结算印章（与练习模式 HandPanel 同一款共享组件；联机文本只报结果不带金额） */}
                    <SettleStamp result={h.result} withAmount={false} />
                  </div>
                ))}
              </div>
            </HandWorkspace>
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
