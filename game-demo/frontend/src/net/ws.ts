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
  private reconnectTimer: number | undefined
  private backoffMs = 500
  private closedByUser = false

  constructor(token: string) {
    this.token = token
  }

  connect(): void {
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
    ws.onclose = () => {
      for (const l of this.statusListeners) l(false)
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
