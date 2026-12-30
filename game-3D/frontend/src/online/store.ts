/**
 * 联机状态：登录态 + 房间/对局快照。
 *
 * <p>页面切换由 react-router 驱动（路由表见 App.tsx）；store 只在收到服务端
 * 推送时通过 bindNavigator 注入的 navigate 同步路由（如开局进对局、被踢回大厅）。
 * room.view / game.view 都是全量快照（增量只体现在 newEvents，用于战报与提示），
 * 权威快照直接替换，显示快照跟随发牌和手势节奏。</p>
 */
import { create } from 'zustand'
import { ApiError, api } from '../api/client'
import type { GameView, RoomView, WelcomeData, ErrorData, AuthResult } from '../net/protocol'
import type { DealerView, GameEvent, HandView } from '../game/types'
import { WsClient } from '../net/ws'
import { AudioManager, type SoundId } from '../audio/AudioManager'
import { fxBus } from '../effects/fxBus'
import { maxPressureTierOf, settleIntensity, tierOf } from '../game/pressure'
import { createReplayPump, ONLINE_REPLAY_DELAYS } from '../game/replayPump'
import { gestureFor, signal } from '../table/rhythm'
import { handPoints } from '../game/viewPoints'
import { session } from '../net/service'

interface QueuedInfo {
  role: 'PLAYER' | 'DEALER'
}

export interface OnlineState {
  ready: boolean // 完成启动检查（localStorage token 探测）
  connected: boolean // WS 在线（断线重连徽标用）
  uid: string
  nickname: string
  balance: number
  room: RoomView | null
  game: GameView | null
  /** 渲染用视图：新局发牌回放期间滞后于权威快照，其余时间与 game 一致（§14.2 双端共用发牌节奏）。 */
  display: GameView | null
  /** 开局事件回放中（禁用操作输入；服务器权威，从不等待渲染）。 */
  replaying: boolean
  queued: QueuedInfo | null
  /** 当前选中的手牌 ID（玩家选自己的手牌 / 庄家选玩家手牌）；全局环境视觉的唯一数据源。 */
  selectedHandId: string | null
  notice: { text: string; seq: number } | null
  // ---- 动作 ----
  bootstrap: () => void
  loginGuest: (nickname: string) => Promise<void>
  registerAccount: (username: string, password: string, nickname?: string) => Promise<void>
  loginAccount: (username: string, password: string) => Promise<void>
  logout: () => void
  createRoom: (allowHumanDealer: boolean, handCount: number) => void
  joinRoom: (roomId: string, role: 'PLAYER' | 'DEALER', handCount: number) => void
  leaveRoom: () => void
  setHands: (handCount: number) => void
  startRound: () => void
  /** 结束页「再来一局」：离开当前房间并按原身份重新进入快速匹配（不在原房间重开）。 */
  rematch: () => void
  joinMatch: (role: 'PLAYER' | 'DEALER', handCount: number) => void
  cancelMatch: () => void
  hit: (handId: string) => void
  stand: (handId: string) => void
  dealerChoose: (choice: 'HIT' | 'STAND') => void
  dealerCompare: (handId: string) => void
  /** 选中一组手牌（玩家：自己的任意手牌；庄家：桌上任意玩家手牌）。 */
  selectHand: (handId: string | null) => void
}

export function hasToken(): boolean {
  return session.token() !== null
}

// ---- 路由桥接：App.tsx 把 react-router 的 navigate 绑进来，推送处理里才能跳转 ----
type Navigator = (to: string) => void
let navigateFn: Navigator | null = null

export function bindNavigator(fn: Navigator | null): void {
  navigateFn = fn
}

function go(to: string): void {
  navigateFn?.(to)
}

let client: WsClient | null = null
/** 用户主动退出的房间：服务端仍会对其推送 room.view（座位保留/结算），全部忽略。 */
let ignoredRoomId: string | null = null

/**
 * 把持久化的全局音频设置（静音/音量）同步给 AudioManager。
 *
 * <p>与练习模式 `startGame` 的 `init → setMuted → setVolume` 一致：音频引擎每次
 * 可能"冷启动"时都必须先灌入持久化设置，再允许环境音（hum）会话启动。
 * 否则 `AudioManager.init()` 会用它自己的默认值（未静音）设置主音量，出现
 * "界面显示静音、实际仍有声音"——刷新/重连中途接入（首份快照不回放历史事件）
 * 时最明显：hum 一旦被权威快照触发就直接以未静音状态播放。</p>
 */
export function syncAudioSettings(): void {
  AudioManager.init()
  AudioManager.setMuted(localStorage.getItem('fd-muted') === '1')
  AudioManager.setVolume(Number(localStorage.getItem('fd-volume') ?? '0.7'))
}

/**
 * 事件 → 音效/特效反馈（§14.3/§14.4）。
 * newEvents 已由服务端按观察者权限过滤（无权信息不下发），可直接驱动；
 * 爆牌/五小龙反馈只下发给拥有者本人，天然满足"爆牌反馈不伪装成结算、不向庄家泄露"。
 * 人类庄观察者的胜负反馈按**庄家视角**翻转（玩家胜 = 庄家负，§对称支付）。
 */
function playEventFeedback(events: GameEvent[]): void {
  if (events.length === 0) return
  syncAudioSettings()
  const s = useOnlineStore.getState()
  const asDealer = !!s.uid && s.game?.humanDealerId === s.uid
  for (const ev of events) {
    switch (ev.type) {
      case 'CardDealt':
        if (ev.handId === 'dealer') {
          AudioManager.play('deal', { volume: 0.8 })
          fxBus.emit({ effect: 'dealerglow', anchorId: 'dealer', intensity: 0.4 })
        } else {
          // 发牌（暗牌轮）与抽牌（明牌 HIT）区分音色（§14.4），与单人模式一致
          AudioManager.play(ev.faceUp ? 'draw' : 'deal')
        }
        break
      case 'CardRevealed':
        AudioManager.play('flip')
        break
      case 'MultiplierChanged': {
        const tier = Math.min(5, tierOf(ev.newValue) || 1)
        AudioManager.play(`multiplier${tier}` as SoundId, { throttleMs: 120 })
        fxBus.emit({ effect: 'multiplier', anchorId: ev.handId, intensity: tierOf(ev.newValue) / 5 })
        break
      }
      case 'HandStood':
        AudioManager.play('stamp')
        break
      case 'HandBusted': // 仅拥有者本人收到
        AudioManager.play('bust')
        fxBus.emit({ effect: 'bust', anchorId: ev.handId, intensity: 0.7 })
        break
      case 'JackFormed':
        AudioManager.play('jack')
        fxBus.emit({ effect: 'jack', anchorId: ev.handId, intensity: 1 })
        break
      case 'FiveDragonFormed': // 仅拥有者本人收到
        AudioManager.play('fiveDragon')
        fxBus.emit({ effect: 'dragon', anchorId: ev.handId, intensity: 1 })
        break
      case 'OperationTimedOut':
        AudioManager.play('timeout')
        break
      case 'DealerHoleRevealed':
        AudioManager.play('dealerReveal')
        fxBus.emit({ effect: 'reveal', anchorId: 'dealer', intensity: 1 })
        break
      case 'DealerDrew':
        AudioManager.play('dealerHit', { throttleMs: 100 })
        break
      case 'DealerStood':
        AudioManager.play('stamp', { volume: 0.7 })
        break
      case 'DealerBusted':
        AudioManager.play('dealerBust')
        fxBus.emit({ effect: 'dealerbust', anchorId: 'dealer', intensity: 1 })
        break
      case 'DealerFiveDragon':
        AudioManager.play('fiveDragon')
        fxBus.emit({ effect: 'dragon', anchorId: 'dealer', intensity: 0.9 })
        break
      case 'DealerBlackjack':
        AudioManager.play('jack')
        fxBus.emit({ effect: 'jack', anchorId: 'dealer', intensity: 0.6 })
        break
      case 'HandSettled': {
        // 庄家观察者按庄家视角翻转（玩家胜/Jack = 庄家负；平局双方中性）
        let mine: string = ev.outcome
        if (asDealer) {
          if (ev.outcome === 'WIN' || ev.outcome === 'JACK_WIN') mine = 'LOSE'
          else if (ev.outcome === 'LOSE') mine = 'WIN'
        }
        switch (mine) {
          case 'WIN':
            AudioManager.play('win')
            fxBus.emit({ effect: 'win', anchorId: ev.handId, intensity: settleIntensity(ev.playerMultiplier) })
            break
          case 'LOSE':
            AudioManager.play('lose')
            fxBus.emit({ effect: 'lose', anchorId: ev.handId, intensity: settleIntensity(ev.playerMultiplier) })
            break
          case 'PUSH':
            AudioManager.play('push')
            fxBus.emit({ effect: 'push', anchorId: ev.handId, intensity: 0.6 })
            break
          case 'JACK_WIN':
            // 拥有者视角：Jack 音效已由 JackFormed 播放；银色爆发也只在 JackFormed
            // 触发一次（同一 Jack 事实不因结算消息重复播放），常驻圣剑由快照驱动
            break
        }
        break
      }
      case 'PhaseChanged':
        AudioManager.play('phase')
        break
      default:
        break
    }
  }
}

// ---------------------------------------------------------------------------
// 新局开局回放（§14.2 双端共用发牌节奏；服务器权威，渲染纯客户端表现）：
// 权威快照先行入库（game），渲染层（display）从空局开始按事件队列滞后回放，
// 排空后与权威快照对齐。回放期间 replaying=true，UI 禁用操作输入；
// 回放中到达的新快照照常替换 game，泵排空时自然对齐——不存在也不需要
// "渲染完成"反向信号，各客户端本地节奏独立，互不需要同步。
// ---------------------------------------------------------------------------

/** 空局视图：保留座位/规则/阶段结构，手牌与庄家牌清空——开局发牌回放的起点。 */
function blankRoundView(view: GameView): GameView {
  const stripHands = (hands: HandView[]): HandView[] =>
    hands.map((h) => ({
      ...h, cards: [], visiblePoints: 0, status: 'PLAYING',
      busted: h.busted ?? false, settled: false, result: null,
    }))
  return {
    ...view,
    dealer: { ...view.dealer, cards: [], faceUpPoints: 0, cardCount: 0 },
    player: view.player ? { ...view.player, hands: stripHands(view.player.hands) } : view.player,
    tablePlayers: view.tablePlayers?.map((p) => ({ ...p, hands: stripHands(p.hands) })),
    newEvents: [],
  }
}

/**
 * 该快照是否为"刚开局"的发牌批（开局回放的判定依据）：
 * 快照自身含 GameStarted、仍在操作阶段、庄家暗牌未揭、所有人 ≤2 张。
 * 真实开局前 room.view(WAITING) 会把 game 清空（cur.game 为 null），因此不能只靠
 * gameId 变化判定；中途回合/重连的全量快照（有人行动过、暗牌已揭）不满足本条件，
 * 直接构建不回放——保留"首接/重连不回放"的既定规则。
 */
function isRoundStartSnapshot(view: GameView): boolean {
  if (view.phase !== 'OPERATION') return false
  if (!view.newEvents.some((e) => e.type === 'GameStarted')) return false
  if (view.dealer.holeRevealed || view.dealer.cards.length > 2) return false
  const allHands = [
    ...(view.player?.hands ?? []),
    ...(view.tablePlayers ?? []).flatMap((p) => p.hands),
  ]
  return allHands.every((h) => h.cards.length <= 2)
}

/**
 * 只克隆受事件影响的手牌（结构共享）：本人 player.hands 与桌位 tablePlayers
 * 两份各自动更新；其余玩家/手牌/卡牌保持旧引用，memo 化的卡牌组件据此跳过
 * 重渲染，回放的每一步只重画受影响的那组手牌。
 */
function updateHandsById(view: GameView, handId: string, mutate: (h: HandView) => void): GameView {
  let { player, tablePlayers } = view
  if (player) {
    const idx = player.hands.findIndex((h) => h.id === handId)
    if (idx >= 0) {
      const hands = player.hands.slice()
      const target = player.hands[idx]
      const hand: HandView = { ...target, cards: [...target.cards] }
      mutate(hand)
      hands[idx] = hand
      player = { ...player, hands }
    }
  }
  if (tablePlayers) {
    let changed = false
    const next = tablePlayers.map((p) => {
      const idx = p.hands.findIndex((h) => h.id === handId)
      if (idx < 0) return p
      changed = true
      const hands = p.hands.slice()
      const target = p.hands[idx]
      const hand: HandView = { ...target, cards: [...target.cards] }
      mutate(hand)
      hands[idx] = hand
      return { ...p, hands }
    })
    if (changed) tablePlayers = next
  }
  return { ...view, player, tablePlayers }
}

/** 把单条事件应用到渲染视图（与练习模式 applyEvent 同一套表现语义，形状为联机 GameView）。 */
function applyEventToGameView(view: GameView, ev: GameEvent): GameView {
  const bustLimit = view.rules.bustLimit
  switch (ev.type) {
    case 'CardDealt': {
      const card = ev.card
        ? { suit: ev.card.suit, rank: ev.card.rank, faceUp: ev.faceUp }
        : { suit: null, rank: null, faceUp: false }
      if (ev.handId === 'dealer') {
        const dealer: DealerView = { ...view.dealer, cards: [...view.dealer.cards] }
        dealer.cards.push(card)
        dealer.cardCount = dealer.cards.length
        dealer.faceUpPoints = handPoints(dealer.cards.filter((c) => c.faceUp), bustLimit)
        return { ...view, dealer }
      }
      return updateHandsById(view, ev.handId, (h) => {
        h.cards.push(card)
        h.visiblePoints = handPoints(h.cards, bustLimit)
      })
    }
    case 'CardRevealed': {
      if (ev.handId === 'dealer') {
        const dealer: DealerView = { ...view.dealer, cards: [...view.dealer.cards] }
        const c = dealer.cards[ev.cardIndex]
        if (c && ev.card) {
          dealer.cards[ev.cardIndex] = { suit: ev.card.suit, rank: ev.card.rank, faceUp: true }
          if (dealer.cards.every((x) => x.faceUp)) {
            dealer.faceUpPoints = handPoints(dealer.cards, bustLimit)
          }
        }
        return { ...view, dealer }
      }
      return updateHandsById(view, ev.handId, (h) => {
        const c = h.cards[ev.cardIndex]
        if (c && ev.card) {
          h.cards[ev.cardIndex] = { suit: ev.card.suit, rank: ev.card.rank, faceUp: true }
          h.visiblePoints = handPoints(h.cards, bustLimit)
        }
      })
    }
    case 'MultiplierChanged':
      return updateHandsById(view, ev.handId, (h) => {
        h.multiplier = ev.newValue
      })
    case 'JackFormed':
      return updateHandsById(view, ev.handId, (h) => {
        h.status = 'JACK'
      })
    case 'FiveDragonFormed':
      return updateHandsById(view, ev.handId, (h) => {
        h.status = 'FIVE_DRAGON'
      })
    case 'HandBusted':
      return updateHandsById(view, ev.handId, (h) => {
        h.busted = true
      })
    case 'HandStood':
      return updateHandsById(view, ev.handId, (h) => {
        if (h.status === 'PLAYING') h.status = 'STAND'
      })
    case 'HandSettled':
      return updateHandsById(view, ev.handId, (h) => {
        h.settled = true
        h.result = {
          outcome: ev.outcome,
          playerMultiplier: ev.playerMultiplier,
          dealerMultiplier: ev.dealerMultiplier,
          amount: ev.amount,
          playerDelta: ev.playerDelta,
          earlyComparison: ev.earlyComparison,
          note: ev.note,
        }
      })
    case 'BalanceChanged':
      if (view.player && ev.playerId === view.player.id) {
        return { ...view, player: { ...view.player, balance: ev.newBalance } }
      }
      return view
    default:
      return view
  }
}

/** 开局回放泵：事件逐条应用到 display，音效/特效随回放节奏逐条触发（不批量抢播）。 */
const roundReplay = createReplayPump({
  apply: (ev) => {
    const s = useOnlineStore.getState()
    if (!s.display) return
    useOnlineStore.setState({ display: applyEventToGameView(s.display, ev) })
    playEventFeedback([ev])
  },
  onBusy: (busy) => useOnlineStore.setState({ replaying: busy }),
  drain: () => {
    // 排空：与权威快照对齐（消除任何漂移）
    const view = useOnlineStore.getState().game
    if (view) {
      useOnlineStore.setState({ display: view })
      AudioManager.updatePressureTier(maxPressureTierOf(view))
    }
  },
}, ONLINE_REPLAY_DELAYS)

// 同桌并行操作共享一条时间线，手势同时演出，快照按到达顺序落地。
// 只延迟显示，不延迟网络动作。断线补发的全量历史不能重新播放。
let revealAt = 0
const reveals = new Set<number>()
function clearReveals() {
  for (const id of reveals) window.clearTimeout(id)
  reveals.clear()
  revealAt = 0
}

function stageSnapshot(view: GameView) {
  let delay = 0
  for (const ev of view.newEvents) {
    const gesture = gestureFor(ev)
    if (gesture) delay = Math.max(delay, signal(gesture))
  }
  const now = performance.now()
  revealAt = Math.max(revealAt, now + delay)
  const timer = window.setTimeout(() => {
    reveals.delete(timer)
    if (useOnlineStore.getState().game?.gameId !== view.gameId) return
    useOnlineStore.setState({ display: view })
    AudioManager.updatePressureTier(maxPressureTierOf(view))
    playEventFeedback(view.newEvents)
  }, revealAt - now)
  reveals.add(timer)
}

/** 离开/重置时清掉回放残留，并结束本局的压迫低鸣会话（hum 淡出停止）。 */
function resetRoundReplay(): void {
  clearReveals()
  roundReplay.clear()
  AudioManager.endPressureSession()
  useOnlineStore.setState({ display: null, replaying: false })
}

function ensureClient(token: string): WsClient {
  if (client) client.close()
  client = new WsClient(token)
  client.onStatus((online) => useOnlineStore.setState({ connected: online }))
  client.onSessionEnd((invalid) => {
    session.end(invalid)
    client = null
    ignoredRoomId = null
    resetRoundReplay()
    useOnlineStore.setState({
      uid: '', nickname: '', balance: 0, room: null, game: null, queued: null, connected: false,
      selectedHandId: null,
      notice: { text: invalid ? '凭证已失效，请重新登录' : '该账号已在其他窗口登录', seq: Date.now() },
    })
    go('/')
  })
  client.onMessage((env) => {
    switch (env.type) {
      case 'welcome': {
        const w = env.data as WelcomeData
        useOnlineStore.setState({ uid: w.uid, nickname: w.nickname, balance: w.balance })
        break
      }
      case 'room.view': {
        const room = env.data as RoomView
        // 已主动退出的房间：余额统一由 balance.sync 维护，不再回到对局页
        if (room.roomId === ignoredRoomId) {
          return
        }
        if (!room.seats.some((s) => s.uid === useOnlineStore.getState().uid)) {
          // 不在座位上（被宽限踢出/房间解散/匹配房销毁）：清状态回大厅
          resetRoundReplay()
          useOnlineStore.setState({ room: null, game: null, queued: null, selectedHandId: null })
          go('/lobby')
          return
        }
        if (room.status === 'WAITING') {
          // 等待新局：清掉上一局的回放残留与快照
          resetRoundReplay()
        }
        useOnlineStore.setState({
          room,
          queued: null,
          // 等待新局时清空旧局快照与选中；SETTLED 保留以便展示结算摘要
          game: room.status === 'WAITING' ? null : useOnlineStore.getState().game,
          display: room.status === 'WAITING' ? null : useOnlineStore.getState().display,
          selectedHandId: room.status === 'WAITING' ? null : useOnlineStore.getState().selectedHandId,
        })
        go(room.status === 'WAITING' ? '/room' : '/game')
        break
      }
      case 'game.view': {
        const view = env.data as GameView
        const cur = useOnlineStore.getState()
        // 音频设置先于任何声音（尤其是下方压迫会话启动的 hum）同步：
        // 首份快照/空事件快照不会走 playEventFeedback，但 hum 会话总会依据权威
        // 快照更新——必须先应用持久化的静音/音量，避免"界面静音但仍在播放"。
        syncAudioSettings()
        // 新局（gameId 变化）重置选中；选中状态始终指向当前对局内的手牌
        const newRound = cur.game !== null && view.gameId !== cur.game.gameId
        let balance = view.player?.balance ?? view.dealer?.accountBalance ?? cur.balance
        // 服务端 BalanceChanged（仅本人可见的事件）同样驱动统一账号余额
        for (const ev of view.newEvents) {
          if (ev.type === 'BalanceChanged' && ev.playerId === cur.uid) {
            balance = ev.newBalance
          }
        }
        // 开局发牌回放判定看快照本身（真实开局前 game 已被 WAITING 清空，
        // 不能只看 gameId 变化）：刚开局的发牌批 → 回放；中途回合/重连全量快照 → 直显。
        const full = view.newEvents.some(e => e.type === 'GameStarted')
        if (newRound || full) clearReveals()
        if ((newRound || cur.game === null) && isRoundStartSnapshot(view)) {
          // 开局：权威快照立即入库，渲染层从空局按事件节奏回放（发牌逐张、
          // 音效随节奏逐条触发）；replaying=true 期间 UI 禁用操作输入。
          roundReplay.clear()
          useOnlineStore.setState({
            game: view,
            balance,
            display: blankRoundView(view),
            ...(newRound ? { selectedHandId: null } : {}),
          })
          roundReplay.enqueue(view.newEvents)
        } else if (cur.game && !newRound && !full && cur.room && cur.room.roomId !== ignoredRoomId) {
          useOnlineStore.setState({ game: view, balance })
          if (cur.replaying) roundReplay.enqueue(view.newEvents)
          else stageSnapshot(view)
        } else {
          roundReplay.clear()
          useOnlineStore.setState({
            game: view, balance, display: view, replaying: false,
            ...(newRound ? { selectedHandId: null } : {}),
          })
        }
        // 环境低鸣会话：以服务端权威快照为唯一数据源（会话键 = 对局 gameId，
        // 新局自动收尾旧会话）。庄家倍率公开、本人倍率自己可见、他人倍率按公开
        // 张数推导——每个客户端只依据自己有权看到的合法状态触发，不读隐藏信息。
        if (cur.room && cur.room.roomId !== ignoredRoomId) {
          AudioManager.beginPressureSession(view.gameId)
          if (!cur.game || newRound || full) AudioManager.updatePressureTier(maxPressureTierOf(view))
        }
        // 匹配组桌/开局时 room.view（PLAYING）先于首份 game.view 到达，
        // 期间 /game 路由守卫会因 game 为空弹回 /room；快照到达后补一次导航。
        if (cur.room && cur.room.roomId !== ignoredRoomId && cur.room.status === 'PLAYING') {
          go('/game')
        }
        break
      }
      case 'balance.sync': {
        // 账号余额统一同步（服务端权威值；玩家与庄家同一机制）
        const d = env.data as { balance: number }
        useOnlineStore.setState({ balance: d.balance })
        break
      }
      case 'match.cancelled':
        useOnlineStore.setState({
          queued: null,
          notice: { text: String(env.data ?? '匹配已取消'), seq: Date.now() },
        })
        break
      case 'error': {
        const e = env.data as ErrorData
        // 负筹码准入拒绝：不进入/不保留任何匹配状态，仅展示拒绝原因
        // （服务端已随拒绝附送 balance.sync 刷新权威余额）
        if (e.code === 'CHIPS_INSUFFICIENT_FOR_PVP') {
          useOnlineStore.setState({
            queued: null,
            notice: { text: e.message, seq: Date.now() },
          })
          break
        }
        useOnlineStore.setState({ notice: { text: e.message, seq: Date.now() } })
        break
      }
      default:
        break
    }
  })
  client.connect()
  return client
}

function saveAuth(auth: AuthResult): void {
  session.login(auth.token)
  ensureClient(auth.token)
  useOnlineStore.setState({ uid: auth.uid, nickname: auth.nickname, balance: auth.balance })
  go('/lobby')
}

export const useOnlineStore = create<OnlineState>((set, get) => ({
  ready: false,
  connected: false,
  uid: '',
  nickname: '',
  balance: 0,
  room: null,
  game: null,
  display: null,
  replaying: false,
  queued: null,
  selectedHandId: null,
  notice: null,

  bootstrap: () => {
    if (get().ready) return
    const token = session.restore()
    if (token) {
      ensureClient(token)
      // 等 welcome 推送补全昵称；路由由 App 的守卫决定（'/' → 有 token 则重定向 /lobby）
    }
    set({ ready: true })
  },

  loginGuest: async (nickname) => saveAuth(await api.guest(nickname)),

  registerAccount: async (username, password, nickname) =>
    saveAuth(await api.register(username, password, nickname)),

  loginAccount: async (username, password) => saveAuth(await api.login(username, password)),

  logout: () => {
    session.end(true)
    client?.close()
    client = null
    ignoredRoomId = null
    resetRoundReplay()
    set({ uid: '', nickname: '', connected: false, room: null, game: null, queued: null, selectedHandId: null })
    go('/')
  },

  createRoom: (allowHumanDealer, handCount) => {
    ignoredRoomId = null
    client?.send({ type: 'room.create', data: { allowHumanDealer, handCount } })
  },
  joinRoom: (roomId, role, handCount) => {
    ignoredRoomId = null
    client?.send({ type: 'room.join', data: { roomId, role, handCount } })
  },
  // 服务端对主动退出者不回包（广播只发给剩余座位），本地直接回大厅；
  // 对局中退出 = 断线语义，座位保留到局间宽限，后续该房间的推送一律忽略
  leaveRoom: () => {
    const cur = get()
    if (cur.room) ignoredRoomId = cur.room.roomId
    client?.send({ type: 'room.leave' })
    resetRoundReplay()
    set({ room: null, game: null, queued: null, selectedHandId: null })
    go('/lobby')
  },
  setHands: (handCount) => client?.send({ type: 'room.setHands', data: { handCount } }),
  startRound: () => client?.send({ type: 'room.start' }),
  rematch: () => {
    const cur = get()
    const mine = cur.room?.seats.find((s) => s.uid === cur.uid)
    const role = mine?.role ?? 'PLAYER'
    const hands = role === 'PLAYER' ? Math.max(2, mine?.handCount ?? 2) : 0
    if (cur.room) {
      ignoredRoomId = cur.room.roomId
      client?.send({ type: 'room.leave' })
    }
    // 重开的是快速匹配，不复用原房间/对局；服务端按现有匹配规则重新分配
    client?.send({ type: 'match.join', data: { role, handCount: hands } })
    resetRoundReplay()
    set({ room: null, game: null, queued: { role }, selectedHandId: null, notice: null })
    go('/lobby')
  },
  joinMatch: (role, handCount) => {
    // 局内退出后座位保留在服务端：再次匹配时服务端会先恢复未结束的对局并推送
    // room.view/game.view。必须清掉本地"已退出房间"的忽略标记，否则恢复推送会被丢弃。
    ignoredRoomId = null
    client?.send({ type: 'match.join', data: { role, handCount } })
    set({ queued: { role }, notice: null })
  },
  cancelMatch: () => {
    client?.send({ type: 'match.cancel' })
    set({ queued: null })
  },
  hit: (handId) => client?.send({ type: 'action.hit', data: { handId } }),
  stand: (handId) => client?.send({ type: 'action.stand', data: { handId } }),
  dealerChoose: (choice) => client?.send({ type: 'action.dealer', data: { choice } }),
  dealerCompare: (handId) => client?.send({ type: 'action.compare', data: { handId } }),
  selectHand: (handId) => set({ selectedHandId: handId }),
}))

export { ApiError }
