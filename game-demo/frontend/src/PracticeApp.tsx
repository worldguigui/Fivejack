import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import EffectsCanvas from './effects/EffectsCanvas'
import { CardDefsHost } from './cards/PlayingCard'
import TopBar from './components/TopBar'
import DealerArea from './components/DealerArea'
import HandPanel from './components/HandPanel'
import ActionBar from './components/ActionBar'
import EventTicker from './components/EventTicker'
import Countdown from './components/Countdown'
import StartOverlay from './components/StartOverlay'
import SettlementBanner from './components/SettlementBanner'
import { HandNav, type HandNavItem } from './components/HandNav'
import { HandWorkspace } from './components/HandWorkspace'
import { useGameLoop } from './hooks/useGameLoop'
import { AudioManager } from './audio/AudioManager'
import { useGameStore } from './game/store'
import { api } from './api/client'
import { useOnlineStore } from './online/store'
import { AmbientPressure } from './components/pressure/AmbientPressure'
import { TableBackdrop } from './components/backdrop/TableBackdrop'
import { ambientOfSelected, selectedStateOf, tierOf } from './game/pressure'

const STATUS_TEXT: Record<string, string> = {
  PLAYING: '操作中',
  STAND: '待比点',
  BUST: '爆牌',
  FIVE_DRAGON: '五小龙',
  JACK: 'JACK',
}

/**
 * 自适应卡宽：内容工作区一次只展示一组手牌，按视口高度收缩到单组面板可完整容纳。
 */
function useCardWidth(): number {
  const [width, setWidth] = useState(96)
  useLayoutEffect(() => {
    const compute = () => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      // 顶栏 + 庄家区 + 底部操作区的固定占用；手机竖屏下各区已收紧，占用更小
      const chromeH = vw <= 640 ? 340 : 428
      const availH = Math.max(200, vh - chromeH)
      // 面板高 ≈ cardW * 1.4 + 112
      const maxByHeight = (availH - 112) / 1.4
      setWidth(Math.round(Math.max(50, Math.min(104, maxByHeight))))
    }
    compute()
    window.addEventListener('resize', compute)
    return () => window.removeEventListener('resize', compute)
  }, [])
  return width
}

function HandsZone() {
  const display = useGameStore((s) => s.display)
  const selectedId = useGameStore((s) => s.selectedId)
  const select = useGameStore((s) => s.select)
  const roundKey = useGameStore((s) => s.view?.gameId ?? '')
  const cardW = useCardWidth()

  // 首份快照直显（不经回放泵）时同样补出默认选中；用户显式选中的手牌不会被抢占
  useEffect(() => {
    useGameStore.getState().ensureSelection()
  }, [display?.hands])

  if (!display || display.hands.length === 0) return null

  const selectedIndex = Math.max(0, display.hands.findIndex((h) => h.id === selectedId))
  const selected = display.hands[selectedIndex]
  const items: HandNavItem[] = display.hands.map((h, i) => ({
    id: h.id,
    label: `第 ${i + 1} 组`,
    pointsText: h.points > 0 ? `${h.points} 点` : `${h.cards.length} 张`,
    multiplierText: `×${h.multiplier}`,
    statusText: h.busted && h.status === 'PLAYING' ? '爆牌 · 可停牌' : (STATUS_TEXT[h.status] ?? h.status),
    tier: tierOf(h.multiplier),
    selected: h.id === selectedId,
    settled: h.settled,
    outcome: h.result?.outcome,
  }))

  return (
    <div className="hand-workbench">
      <HandNav items={items} onSelect={select} />
      <HandWorkspace
        handId={selected.id}
        tier={tierOf(selected.multiplier)}
        status={selected.status}
        settled={selected.settled}
        busted={selected.busted || selected.status === 'BUST'}
        special={selected.status === 'FIVE_DRAGON' || selected.status === 'JACK'}
        outcome={selected.result?.outcome}
        roundKey={roundKey}
      >
        <section className="hands-zone" style={{ ['--card-w' as string]: `${cardW}px` }}>
          {/* 面板保持挂载、仅隐藏未选中项：切换菜单不重置手牌数据与动画 */}
          <div className="hands-zone-inner">
            {display.hands.map((hand, i) => (
              <HandPanel key={hand.id} hand={hand} index={i} />
            ))}
          </div>
        </section>
      </HandWorkspace>
    </div>
  )
}

/** 练习模式（单人）：独立游戏内筹码；退出时由服务端结算补充负余额账号。 */
export default function PracticeApp({ onExit }: { onExit: () => void }) {
  const view = useGameStore((s) => s.view)
  const hit = useGameStore((s) => s.hit)
  const stand = useGameStore((s) => s.stand)
  const [shaking, setShaking] = useState(false)
  const [exiting, setExiting] = useState(false)

  useGameLoop()

  // 进入练习先校正本地残留：服务端已没有进行中的会话（上一局已退出结算/后端重启）时，
  // 清掉内存里的旧现场，避免"能进页面却无法操作"；仍有会话则由轮询恢复现场继续对局。
  useEffect(() => {
    const view = useGameStore.getState().view
    if (!view) return
    void api.state(view.eventCursor).then((v) => {
      if (!v) useGameStore.getState().reset()
    }).catch(() => {
      /* 后端未就绪：保留现场，轮询会继续重试 */
    })
  }, [])

  // 全局环境层：跟随当前选中的手牌（§视觉状态系统）——
  // 切换选中即切换环境；选中已结算手牌展示其最终结果反馈；与其它手牌无关。
  const ambient = useGameStore((s) => {
    const selected = s.display?.hands.find((h) => h.id === s.selectedId)
    return ambientOfSelected(selectedStateOf(selected))
  })

  // 全局震屏（由特效层按需触发）
  useEffect(() => {
    let timer: number | undefined
    const onShake = () => {
      setShaking(false)
      requestAnimationFrame(() => setShaking(true))
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setShaking(false), 450)
    }
    window.addEventListener('fd-shake', onShake)
    return () => {
      window.removeEventListener('fd-shake', onShake)
      window.clearTimeout(timer)
    }
  }, [])

  // 键盘快捷键：H 抽牌 / S 停牌
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'h' || e.key === 'H') void hit()
      if (e.key === 's' || e.key === 'S') void stand()
    },
    [hit, stand],
  )
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])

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

  return (
    <div className={`app${shaking ? ' is-shaking' : ''}`}>
      {/* 牌面共享 SVG 资源定义（渐变/滤镜/图案全文档只挂一份） */}
      <CardDefsHost />
      {/* 牌桌背景（四层：材质/血迹/宗教装饰/烟雾；单人联机共用，随全局压迫等级变化） */}
      <TableBackdrop ambient={ambient} seed={view?.gameId ?? 'practice'} />
      <EffectsCanvas />
      <AmbientPressure level={ambient} />
      <button className="btn-ghost practice-back" disabled={exiting} onClick={() => void exitPractice()}>← 返回大厅</button>
      <div className="table-felt">
        <TopBar />
        <div className="dealer-row">
          <DealerArea />
          <div className="dealer-side">
            <Countdown />
          </div>
        </div>
        <HandsZone />
        <div className="table-bottom">
          <EventTicker />
          <ActionBar />
        </div>
        <SettlementBanner />
      </div>
      <AnimatePresence>{!view && <StartOverlay />}</AnimatePresence>
    </div>
  )
}
