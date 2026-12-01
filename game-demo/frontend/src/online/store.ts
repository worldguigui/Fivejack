/**
 * 联机状态：登录态 + 房间/对局快照。
 *
 * <p>页面切换由 react-router 驱动（路由表见 App.tsx）；store 只在收到服务端
 * 推送时通过 bindNavigator 注入的 navigate 同步路由（如开局进对局、被踢回大厅）。
 * room.view / game.view 都是全量快照（增量只体现在 newEvents，用于战报与提示），
 * 前端直接替换即可，不需要本地事件回放。</p>
 */
import { create } from 'zustand'
import { ApiError, api } from '../api/client'
import type { GameView, RoomView, WelcomeData, ErrorData, AuthResult } from '../net/protocol'
import type { GameEvent } from '../game/types'
import { WsClient } from '../net/ws'
import { AudioManager, type SoundId } from '../audio/AudioManager'
import { fxBus } from '../effects/fxBus'
import { settleIntensity, tierOf } from '../game/pressure'

const TOKEN_KEY = 'fd-token'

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
  queued: QueuedInfo | null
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
}

export function hasToken(): boolean {
  return localStorage.getItem(TOKEN_KEY) !== null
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
 * 事件 → 音效/特效反馈（§14.3/§14.4）。
 * newEvents 已由服务端按观察者权限过滤（无权信息不下发），可直接驱动；
 * 爆牌/五小龙反馈只下发给拥有者本人，天然满足"爆牌反馈不伪装成结算、不向庄家泄露"。
 */
function playEventFeedback(events: GameEvent[]): void {
  if (events.length === 0) return
  AudioManager.init()
  AudioManager.setMuted(localStorage.getItem('fd-muted') === '1')
  AudioManager.setVolume(Number(localStorage.getItem('fd-volume') ?? '0.7'))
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
      case 'HandSettled':
        switch (ev.outcome) {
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
            // Jack 音效已由 JackFormed 播放，这里补结算光环
            fxBus.emit({ effect: 'jack', anchorId: ev.handId, intensity: 0.8 })
            break
        }
        break
      case 'PhaseChanged':
        AudioManager.play('phase')
        break
      default:
        break
    }
  }
}

function ensureClient(token: string): WsClient {
  if (client) client.close()
  client = new WsClient(token)
  const store = useOnlineStore.getState()

  client.onStatus((online) => useOnlineStore.setState({ connected: online }))
  // 账号在其他窗口登录被顶替：静默登出回登录页（token 已失效，重连只会互换顶替）
  client.onReplaced(() => {
    localStorage.removeItem(TOKEN_KEY)
    client = null
    ignoredRoomId = null
    useOnlineStore.setState({
      uid: '', nickname: '', balance: 0, room: null, game: null, queued: null, connected: false,
      notice: { text: '该账号已在其他窗口登录', seq: Date.now() },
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
          useOnlineStore.setState({ room: null, game: null, queued: null })
          go('/lobby')
          return
        }
        useOnlineStore.setState({
          room,
          queued: null,
          // 等待新局时清空旧局快照；SETTLED 保留以便展示结算摘要
          game: room.status === 'WAITING' ? null : useOnlineStore.getState().game,
        })
        go(room.status === 'WAITING' ? '/room' : '/game')
        break
      }
      case 'game.view': {
        const view = env.data as GameView
        const cur = useOnlineStore.getState()
        useOnlineStore.setState({
          game: view,
          // 玩家观察者可从快照自见余额；庄家观察者的余额统一由 balance.sync 维护
          balance: view.player?.balance ?? cur.balance,
        })
        // 服务端确认的事件 → 音效/特效反馈（首次接入的全量快照不回放历史反馈）
        if (cur.game && cur.room && cur.room.roomId !== ignoredRoomId) {
          playEventFeedback(view.newEvents)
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
  localStorage.setItem(TOKEN_KEY, auth.token)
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
  queued: null,
  notice: null,

  bootstrap: () => {
    const token = localStorage.getItem(TOKEN_KEY)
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
    localStorage.removeItem(TOKEN_KEY)
    client?.close()
    client = null
    ignoredRoomId = null
    set({ uid: '', nickname: '', room: null, game: null, queued: null })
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
    set({ room: null, game: null, queued: null })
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
    set({ room: null, game: null, queued: { role }, notice: null })
    go('/lobby')
  },
  joinMatch: (role, handCount) => {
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
}))

export { ApiError }
