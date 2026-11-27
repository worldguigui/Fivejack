/**
 * 特效事件总线：store 只发布语义化特效请求，PixiJS 画布层订阅执行。
 * 游戏状态层不依赖任何渲染实现。
 */
export type FxEffect =
  | 'multiplier'
  | 'win'
  | 'lose'
  | 'push'
  | 'dragon'
  | 'jack'
  | 'reveal'
  | 'dealerbust'
  | 'bust'
  | 'dealerglow'

export interface FxRequest {
  effect: FxEffect
  /** 锚点 id（hand-1 / dealer 等），为空时使用画面中心。 */
  anchorId?: string
  /** 强度 0~1。 */
  intensity?: number
}

type Listener = (req: FxRequest) => void

const listeners = new Set<Listener>()

export const fxBus = {
  emit(req: FxRequest) {
    listeners.forEach((l) => l(req))
  },
  subscribe(l: Listener): () => void {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}
