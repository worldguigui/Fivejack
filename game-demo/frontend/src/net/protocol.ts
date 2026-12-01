/**
 * 联机协议契约：{type, data} 信封 + 房间/大厅视图。
 * 与后端 RoomView / SeatView / OnlineWebSocketHandler 一一对应。
 */
import type { GameView } from '../game/types'

/** 服务端推送信封。 */
export interface Envelope<T = unknown> {
  type: string
  data: T
}

/** 客户端 → 服务端消息（type + data）。 */
export type ClientMessage =
  | { type: 'ping' }
  | { type: 'room.create'; data: { allowHumanDealer: boolean; handCount: number } }
  | { type: 'room.join'; data: { roomId: string; role: 'PLAYER' | 'DEALER'; handCount: number } }
  | { type: 'room.leave' }
  | { type: 'room.setHands'; data: { handCount: number } }
  | { type: 'room.start' }
  | { type: 'match.join'; data: { role: 'PLAYER' | 'DEALER'; handCount: number } }
  | { type: 'match.cancel' }
  | { type: 'action.hit'; data: { handId: string } }
  | { type: 'action.stand'; data: { handId: string } }
  | { type: 'action.dealer'; data: { choice: 'HIT' | 'STAND' } }
  | { type: 'action.compare'; data: { handId: string } }

export interface WelcomeData {
  uid: string
  nickname: string
  balance: number
}

export interface ErrorData {
  code: string
  message: string
}

export interface SeatView {
  uid: string
  nickname: string
  role: 'PLAYER' | 'DEALER'
  handCount: number
  online: boolean
  balance: number
  deadlineRemainingMs: number | null
}

export interface RoomView {
  roomId: string
  status: 'WAITING' | 'PLAYING' | 'SETTLED'
  hostUid: string
  allowHumanDealer: boolean
  baseBet: number
  operationSeconds: number
  round: number
  humanDealerUid: string | null
  seats: SeatView[]
}

// ---------------------------------------------------------------------------
// 大厅 HTTP API
// ---------------------------------------------------------------------------

export interface AuthResult {
  uid: string
  nickname: string
  token: string
  balance: number
}

export interface GameRecordView {
  id: number
  uid: string
  gameId: string
  roomId: string
  role: 'PLAYER' | 'DEALER'
  handCount: number
  netProfit: number
  balanceAfter: number
  settledMs: number
}

export interface RecordsResponse {
  uid: string
  nickname: string
  balance: number
  records: GameRecordView[]
}

export interface LeaderboardResponse {
  top: Array<{ uid: string; nickname: string; balance: number }>
}

export type { GameView }
