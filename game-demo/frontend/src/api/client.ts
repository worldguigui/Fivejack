import type { GameView } from '../game/types'

/** 构建时注入的子路径前缀：dev 为 "/"（vite 代理），生产（vite build --base=/fj/）为 "/fj/"。 */
const BASE = import.meta.env.BASE_URL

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
  if (res.status === 204) {
    // 未开局时的轮询空响应（冷启动降噪）
    return null as T
  }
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

export interface PracticeExitResult {
  sessionId: string | null
  replenished: number
  balance: number
}

/** 单人模式 API 统一携带登录 token：会话归属账号，退出时才能执行结算。 */
const practiceToken = (): string | null => {
  try {
    return localStorage.getItem('fd-token')
  } catch {
    return null
  }
}

export const api = {
  start: (params: StartParams) => post<GameView>(`${BASE}api/game/start`, { token: practiceToken(), ...params }),
  state: (since: number) => get<GameView>(`${BASE}api/game/state?token=${encodeURIComponent(practiceToken() ?? '')}&since=${since}`),
  action: (handId: string, type: 'HIT' | 'STAND') =>
    post<GameView>(`${BASE}api/game/action`, { token: practiceToken(), handId, type }),
  dealerAction: () => post<GameView>(`${BASE}api/game/dealer-action?token=${encodeURIComponent(practiceToken() ?? '')}`),
  restart: () => post<GameView>(`${BASE}api/game/restart?token=${encodeURIComponent(practiceToken() ?? '')}`),
  /** 页面加载（刷新）上报：允许下一次重新开始时回到初始游戏内筹码。 */
  freshLoad: () => post<unknown>(`${BASE}api/game/fresh-load?token=${encodeURIComponent(practiceToken() ?? '')}`),
  /** 退出单人模式：服务端执行一次退出结算（幂等），返回最新账号余额。 */
  practiceExit: () => post<PracticeExitResult>(`${BASE}api/game/practice/exit?token=${encodeURIComponent(practiceToken() ?? '')}`),
  // ---- 大厅（联机） ----
  guest: (nickname: string) => post<import('../net/protocol').AuthResult>(`${BASE}api/auth/guest`, { nickname }),
  register: (username: string, password: string, nickname?: string) =>
    post<import('../net/protocol').AuthResult>(`${BASE}api/auth/register`, { username, password, nickname }),
  login: (username: string, password: string) =>
    post<import('../net/protocol').AuthResult>(`${BASE}api/auth/login`, { username, password }),
  records: (token: string, limit = 20) =>
    get<import('../net/protocol').RecordsResponse>(`${BASE}api/records?token=${encodeURIComponent(token)}&limit=${limit}`),
  leaderboard: (limit = 10) =>
    get<import('../net/protocol').LeaderboardResponse>(`${BASE}api/leaderboard?limit=${limit}`),
}
