import type { GameEvent } from './types'
import { gestureFor, signal } from '../table/rhythm'

/**
 * 事件回放泵（单人 / 联机共用，§14.2 双端共用表现）：
 * 权威快照先行入库，显示层通过事件队列按节奏滞后回放；
 * 队列排空后由调用方与最新权威快照对齐，保证动画不会造成前后端状态不一致。
 *
 * 同步模型（服务器权威，渲染纯客户端表现）：
 * - 服务器从不等待任何客户端的渲染进度——不存在也不需要"渲染完成"反向信号；
 * - 回放期间 busy=true，调用方据此禁用操作输入（操作窗口 60s ≫ 回放几秒）；
 * - 回放期间到达的新事件继续排队按序回放；各客户端本地节奏独立，互不需要同步；
 * - 断线重连/刷新首接不回放（调用方直接按快照构建显示层）。
 */

/** 事件回放节奏（毫秒）——练习模式的默认节奏表。 */
export const REPLAY_DELAYS: Record<string, number> = {
  GameStarted: 200,
  PhaseChanged: 420,
  CardDealt: 265,
  CardRevealed: 230,
  MultiplierChanged: 640,
  HandStood: 480,
  HandBusted: 780,
  JackFormed: 1500,
  FiveDragonFormed: 1650,
  OperationTimedOut: 620,
  DealerHoleRevealed: 980,
  DealerDrew: 500,
  DealerStood: 420,
  DealerBusted: 980,
  DealerFiveDragon: 1450,
  DealerBlackjack: 1500,
  DealerInitialTwentyOne: 980,
  HandSettled: 980,
  BalanceChanged: 130,
  DeckReshuffled: 320,
}

/** 联机开局回放节奏：多人桌事件多（5 人桌约 22 条），整体提速保证回放 ≈ 4s。 */
export const ONLINE_REPLAY_DELAYS: Record<string, number> = {
  ...REPLAY_DELAYS,
  GameStarted: 150,
  PhaseChanged: 300,
  CardDealt: 200,
  CardRevealed: 240,
  MultiplierChanged: 300,
  HandStood: 240,
  JackFormed: 700,
  FiveDragonFormed: 700,
  HandSettled: 450,
  DealerHoleRevealed: 500,
  DealerBlackjack: 700,
  BalanceChanged: 100,
  DeckReshuffled: 150,
}

export interface ReplayPumpHooks {
  /** 单条事件应用到显示层（调用方的 setState / 音效 / 特效）。 */
  apply(ev: GameEvent): void
  /** 回放开始/结束（busy 状态变化；调用方据此禁用操作输入）。 */
  onBusy?(busy: boolean): void
  /** 队列排空：与最新权威快照对齐 + 其他收尾（补默认选中等）。 */
  drain(): void
}

export interface ReplayPump {
  /** 追加一批事件并启动回放（已在回放中则入队接续播放）。 */
  enqueue(events: GameEvent[]): void
  /** 清空未回放的事件（新局重置/离开房间），不改变 busy 状态。 */
  clear(): void
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

export function createReplayPump(
  hooks: ReplayPumpHooks,
  delays: Record<string, number> = REPLAY_DELAYS,
): ReplayPump {
  const queue: GameEvent[] = []
  let pumping = false
  let round = 0

  async function pump() {
    if (pumping) return
    const current = round
    pumping = true
    hooks.onBusy?.(true)
    try {
      while (queue.length > 0) {
        const ev = queue.shift() as GameEvent
        const gesture = gestureFor(ev)
        if (gesture) {
          await sleep(signal(gesture))
          if (current !== round) return
        }
        hooks.apply(ev)
        const gap = delays[ev.type] ?? 150
        // 多组手牌时缩短开场发牌间隔，主动手势保持独立的完整节拍。
        const opening = ev.type === 'CardDealt' || ev.type === 'CardRevealed'
        await sleep(!gesture && opening && queue.length > 14 ? Math.min(gap, 4200 / queue.length) : gap)
        if (current !== round) return
      }
      hooks.drain()
    } finally {
      if (current === round) {
        pumping = false
        hooks.onBusy?.(false)
      }
    }
  }

  return {
    enqueue(events) {
      if (events.length === 0) return
      queue.push(...events)
      void pump()
    },
    clear() {
      round++
      pumping = false
      queue.length = 0
    },
  }
}
