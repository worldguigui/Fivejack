import type { GameView } from '../game/types'

/** 后端规则异常的错误体。 */
export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return handle<T>(res)
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path)
  return handle<T>(res)
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let code = 'HTTP_' + res.status
    let message = res.statusText
    try {
      const data = await res.json()
      if (data && data.code) {
        code = data.code
        message = data.message
      }
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new ApiError(code, message)
  }
  return res.json() as Promise<T>
}

export interface StartParams {
  handCount: number
  baseBet?: number
  operationSeconds?: number
}

export const api = {
  start: (params: StartParams) => post<GameView>('/api/game/start', params),
  state: (since: number) => get<GameView>(`/api/game/state?since=${since}`),
  action: (handId: string, type: 'HIT' | 'STAND') =>
    post<GameView>('/api/game/action', { handId, type }),
  dealerAction: () => post<GameView>('/api/game/dealer-action'),
  restart: () => post<GameView>('/api/game/restart'),
  /** 页面加载（刷新）上报：允许下一次重新开始时回到初始筹码。 */
  freshLoad: () => post<unknown>('/api/game/fresh-load'),
}
