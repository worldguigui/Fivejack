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
import { WsClient } from '../net/ws'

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
  joinMatch: (role: 'PLAYER' | 'DEALER', handCount: number) => void
  cancelMatch: () => void
  hit: (handId: string) => void
  stand: (handId: string) => void
  dealerChoose: (choice: 'HIT' | 'STAND') => void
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

function ensureClient(token: string): WsClient {
  if (client) client.close()
  client = new WsClient(token)
  const store = useOnlineStore.getState()

  client.onStatus((online) => useOnlineStore.setState({ connected: online }))
  client.onMessage((env) => {
    switch (env.type) {
      case 'welcome': {
        const w = env.data as WelcomeData
        useOnlineStore.setState({ uid: w.uid, nickname: w.nickname, balance: w.balance })
        break
      }
      case 'room.view': {
        const room = env.data as RoomView
        const cur = useOnlineStore.getState()
        if (room.roomId === ignoredRoomId) {
          // 已主动退出的房间：只同步余额（结算会改），不再回到对局页
          const mine = room.seats.find((s) => s.uid === cur.uid)
          if (mine) useOnlineStore.setState({ balance: mine.balance })
          return
        }
        if (!room.seats.some((s) => s.uid === cur.uid)) {
          // 不在座位上（被宽限踢出/房间解散）：清状态回大厅
          useOnlineStore.setState({ room: null, game: null, queued: null })
          go('/lobby')
          return
        }
        useOnlineStore.setState({
          room,
          queued: null,
          // 等待新局时清空旧局快照；SETTLED 保留以便展示结算摘要
          game: room.status === 'WAITING' ? null : cur.game,
        })
        go(room.status === 'WAITING' ? '/room' : '/game')
        break
      }
      case 'game.view': {
        // 只更新数据，不导航：进入对局页由 room.view 的状态变化驱动
        const view = env.data as GameView
        const cur = useOnlineStore.getState()
        useOnlineStore.setState({
          game: view,
          balance: view.player ? view.player.balance : cur.balance,
        })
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
}))

export { ApiError }
