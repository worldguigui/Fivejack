import { useEffect } from 'react'
import { useGameStore } from '../game/store'

/**
 * 轮询游戏状态：服务端是权威时钟，前端通过增量事件回放保持同步。
 * 切换 WebSocket 时只需替换本 hook 的传输方式，事件模型不变。
 */
export function useGameLoop() {
  const gameId = useGameStore((s) => s.view?.gameId)
  const phase = useGameStore((s) => s.view?.phase)

  useEffect(() => {
    // 挂载时先上报“页面已刷新”，再拉取一次：刷新后可直接恢复对局，
    // 同时下一次“再来一局”从初始筹码重新开始（筹码仅在未刷新的连续对局间累积）。
    const store = useGameStore.getState()
    void store.notifyFreshLoad().then(() => store.poll())
    if (!gameId) return
    const interval = setInterval(() => {
      void useGameStore.getState().poll()
    }, 900)
    return () => clearInterval(interval)
  }, [gameId])

  // 结算完成后降频轮询（仅等待可能的后续事件）
  useEffect(() => {
    if (phase !== 'SETTLED') return
    const interval = setInterval(() => {
      void useGameStore.getState().poll()
    }, 2500)
    return () => clearInterval(interval)
  }, [phase])
}
