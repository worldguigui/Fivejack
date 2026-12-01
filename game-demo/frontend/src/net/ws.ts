/**
 * 联机 WebSocket 客户端：自动重连（指数退避）+ 请求式 send。
 *
 * <p>断线后指数退避重连（0.5s→1s→2s→…上限 8s），重连成功由服务端
 * 全量快照恢复现场（断线重连规则见 GAME_DESIGN.md §9.3）。</p>
 */
import type { Envelope } from './protocol'

type MessageHandler = (env: Envelope) => void

export class WsClient {
  private ws: WebSocket | null = null
  private token: string
  private handlers = new Set<MessageHandler>()
  private statusListeners = new Set<(online: boolean) => void>()
  private replacedListeners = new Set<() => void>()
  private reconnectTimer: number | undefined
  private backoffMs = 500
  private closedByUser = false
  /** 服务端明确要求停止（账号被顶替）后不再自动重连。 */
  private stopped = false

  constructor(token: string) {
    this.token = token
  }

  connect(): void {
    if (this.stopped) {
      return
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }
    this.closedByUser = false
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    // WS 路径同样按构建注入的 base 拼接：dev "/" → /ws（vite 代理），生产 "/fj/" → /fj/ws（网关反代）
    const ws = new WebSocket(
      `${proto}://${location.host}${import.meta.env.BASE_URL}ws?token=${encodeURIComponent(this.token)}`,
    )
    this.ws = ws

    ws.onopen = () => {
      this.backoffMs = 500
      for (const l of this.statusListeners) l(true)
    }
    ws.onmessage = (e) => {
      try {
        const env = JSON.parse(e.data as string) as Envelope
        for (const h of this.handlers) h(env)
      } catch {
        /* 非 JSON 消息忽略 */
      }
    }
    ws.onclose = (e) => {
      for (const l of this.statusListeners) l(false)
      // 同账号在其他窗口登录被服务端顶替（1013 SERVICE_OVERLOAD）：
      // 立即重连只会形成两个窗口互相顶替的风暴，停止自动重连并通知上层登出。
      if (e.code === 1013) {
        this.stopped = true
        for (const l of this.replacedListeners) l()
        return
      }
      if (!this.closedByUser) this.scheduleReconnect()
    }
    ws.onerror = () => ws.close()
  }

  private scheduleReconnect(): void {
    window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = window.setTimeout(() => this.connect(), this.backoffMs)
    this.backoffMs = Math.min(this.backoffMs * 2, 8000)
  }

  onMessage(handler: MessageHandler): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  onStatus(listener: (online: boolean) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  /** 账号在其他窗口登录被顶替（1013）时回调。 */
  onReplaced(listener: () => void): () => void {
    this.replacedListeners.add(listener)
    return () => this.replacedListeners.delete(listener)
  }

  send(message: { type: string; data?: unknown }): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message))
    }
  }

  /** 主动断开（退出登录）。 */
  close(): void {
    this.closedByUser = true
    window.clearTimeout(this.reconnectTimer)
    this.ws?.close()
    this.ws = null
  }
}
