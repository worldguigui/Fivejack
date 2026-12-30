import { useEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import StartOverlay from './components/StartOverlay'
import { useGameLoop } from './hooks/useGameLoop'
import { AudioManager } from './audio/AudioManager'
import { useGameStore } from './game/store'
import { api } from './api/client'
import { useOnlineStore } from './online/store'
import GameTable from './table/GameTable'
import { Preview } from './table/Scene'

/** 练习模式（单人）：独立游戏内筹码；退出时由服务端结算补充负余额账号。 */
export default function PracticeApp({ onExit }: { onExit: () => void }) {
  const view = useGameStore((s) => s.view)
  const display = useGameStore((s) => s.display)
  const selectedId = useGameStore((s) => s.selectedId)
  const select = useGameStore((s) => s.select)
  const hit = useGameStore((s) => s.hit)
  const stand = useGameStore((s) => s.stand)
  const muted = useGameStore((s) => s.muted)
  const volume = useGameStore((s) => s.volume)
  const toggleMute = useGameStore((s) => s.toggleMute)
  const setVolume = useGameStore((s) => s.setVolume)
  const [exiting, setExiting] = useState(false)
  const [sending, setSending] = useState(false)
  const busy = useGameStore((s) => s.busy)
  const restart = useGameStore((s) => s.restartGame)
  const step = useGameStore((s) => s.dealerStepOnce)
  useGameLoop()

  // 进入练习先校正本地残留：服务端已没有进行中的会话（上一局已退出结算/后端重启）时，
  // 清掉内存里的旧现场，避免"能进页面却无法操作"；仍有会话则由轮询恢复现场继续对局。
  useEffect(() => {
    const view = useGameStore.getState().view
    if (!view) return
    void api
      .state(view.eventCursor)
      .then((v) => {
        if (!v) useGameStore.getState().reset()
      })
      .catch(() => {
        /* 后端未就绪：保留现场，轮询会继续重试 */
      })
  }, [])

  // 首份快照直显（不经回放泵）时同样补出默认选中；用户显式选中的手牌不会被抢占
  useEffect(() => {
    useGameStore.getState().ensureSelection()
  }, [display?.hands])

  // 退出：先请求服务端执行一次退出结算（幂等），同步最新账号余额后回大厅
  const exitPractice = async () => {
    if (exiting) return
    setExiting(true)
    AudioManager.endPressureSession() // 结束本局压迫会话：淡出并停止环境低鸣
    try {
      const result = await api.practiceExit()
      useOnlineStore.setState({ balance: result.balance })
      if (result.replenished > 0) {
        useOnlineStore.setState({
          notice: { text: `单人模式结算：账号负余额已补充 ${result.replenished} 筹码`, seq: Date.now() },
        })
      }
    } catch {
      /* 匿名/未登录等场景：无结算，直接返回 */
    }
    // 退出即销毁本地现场：服务端会话已随退出结算销毁，重新进入必须是干净的新局
    //（否则会显示上一局残留的面板，但服务端已无会话，任何操作都会失败）。
    useGameStore.getState().reset()
    onExit()
  }

  function send(action: () => Promise<void>) {
    if (sending || busy) return
    setSending(true)
    void action().finally(() => setSending(false))
  }

  if (!view || !display)
    return (
      <div className="game3d">
        <Preview />
        <AnimatePresence>
          <StartOverlay onExit={onExit} />
        </AnimatePresence>
      </div>
    )
  const hands = display.hands.map((h) => ({ ...h, visiblePoints: h.points }))
  return (
    <GameTable
      key={view.gameId}
      dealer={display.dealer}
      dealerName="庄家"
      player={{ ...view.player, hands }}
      phase={display.phase}
      countdown={view.countdown}
      balance={display.balance}
      busy={busy || sending || exiting}
      selected={selectedId}
      select={select}
      hit={() => send(hit)}
      stand={() => send(stand)}
      again={() => send(restart)}
      step={() => send(step)}
      leave={exitPractice}
      muted={muted}
      volume={volume}
      toggleMute={toggleMute}
      setVolume={setVolume}
    />
  )
}
