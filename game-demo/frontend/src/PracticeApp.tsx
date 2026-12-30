import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import EffectsCanvas from './effects/EffectsCanvas'
import { CardDefsHost } from './cards/PlayingCard'
import TopBar from './components/TopBar'
import DealerArea from './components/DealerArea'
import HandPanel from './components/HandPanel'
import ActionBar from './components/ActionBar'
import Countdown from './components/Countdown'
import StartOverlay from './components/StartOverlay'
import SettlementBanner from './components/SettlementBanner'
import { HandNav, type HandNavItem } from './components/HandNav'
import { HandWorkspace } from './components/HandWorkspace'
import { HandEffectStage } from './components/HandEffectStage'
import { useGameLoop } from './hooks/useGameLoop'
import { useCardWidth } from './hooks/useCardWidth'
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
  const [shaking, setShaking] = useState(false)
  const [exiting, setExiting] = useState(false)
  /** 竖屏抽屉菜单开合；桌面由 CSS 常驻显示。 */
  const [drawerOpen, setDrawerOpen] = useState(false)
  const cardW = useCardWidth()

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

  // 首份快照直显（不经回放泵）时同样补出默认选中；用户显式选中的手牌不会被抢占
  useEffect(() => {
    useGameStore.getState().ensureSelection()
  }, [display?.hands])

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

  const hands = display?.hands ?? []
  const selectedIndex = Math.max(0, hands.findIndex((h) => h.id === selectedId))
  const selected = hands[selectedIndex]
  const items: HandNavItem[] = hands.map((h, i) => ({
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
    <div className={`app${shaking ? ' is-shaking' : ''}`}>
      {/* 牌面共享 SVG 资源定义（渐变/滤镜/图案全文档只挂一份） */}
      <CardDefsHost />
      {/* 牌桌背景（四层：材质/血迹/宗教装饰/烟雾；单人联机共用，随全局压迫等级变化） */}
      <TableBackdrop ambient={ambient} seed={view?.gameId ?? 'practice'} />
      <EffectsCanvas />
      <AmbientPressure level={ambient} />
      <div className="table-felt">
        <TopBar
          phase={view?.phase}
          balance={display?.balance}
          muted={muted}
          volume={volume}
          onToggleMute={toggleMute}
          onVolumeChange={setVolume}
        />
        <button
          className="ui-drawer-toggle"
          aria-label={drawerOpen ? '收起菜单' : '展开菜单'}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          {drawerOpen ? '✕' : '☰'}
        </button>
        {drawerOpen && (
          <button className="ui-drawer-backdrop" aria-label="收起菜单" onClick={() => setDrawerOpen(false)} />
        )}
        <div className="ui-shell">
          <aside className={`ui-sidebar${drawerOpen ? ' is-open' : ''}`}>
            <HandNav
              items={items}
              onSelect={(id) => { select(id); setDrawerOpen(false) }}
            />
            <button className="ui-side-back" disabled={exiting} onClick={() => void exitPractice()}>
              ← 返回大厅
            </button>
          </aside>

          {selected && (
            <main className="ui-main">
              <HandWorkspace>
                {/* 庄家手牌展示区：位于特效舞台之外，不受手牌特效影响 */}
                <div className="ui-main-inner ui-main-top">
                  <div className="ui-crumb">游戏<span>/</span>手牌</div>

                  {/* 庄家区：标题（右侧倒计时）+ 庄家手牌，DealerArea 自身注册 'dealer' 特效锚点 */}
                  <section className="ui-block">
                    <div className="ui-section-head">
                      <h2 className="ui-section-title">庄家手牌</h2>
                      <div className="dealer-side"><Countdown /></div>
                    </div>
                    <div className="ui-dealer-row">
                      <DealerArea />
                    </div>
                  </section>
                </div>

                {/* 手牌特效舞台：占据除左侧菜单与庄家展示区外的主内容区域 */}
                <HandEffectStage
                  handId={selected.id}
                  tier={tierOf(selected.multiplier)}
                  special={selected.status === 'FIVE_DRAGON' || selected.status === 'JACK'}
                  jack={selected.status === 'JACK'}
                  busted={selected.busted || selected.status === 'BUST'}
                  settled={selected.settled}
                  outcome={selected.result?.outcome ?? null}
                  roundKey={view?.gameId ?? ''}
                  viewerIsOwner
                >
                  <div className="ui-main-inner ui-main-stage">
                    <section className="ui-block">
                      <div className="ui-section-head">
                        <h1 className="ui-section-title">第 {selectedIndex + 1} 组</h1>
                      </div>
                      <div className="hands-zone" style={{ ['--card-w' as string]: `${cardW}px` }}>
                        {/* 面板保持挂载、仅隐藏未选中项：切换菜单不重置手牌数据与动画 */}
                        <div className="hands-zone-inner">
                          {hands.map((hand, i) => (
                            <HandPanel key={hand.id} hand={hand} index={i} />
                          ))}
                        </div>
                      </div>
                    </section>

                    <ActionBar />
                  </div>
                </HandEffectStage>
              </HandWorkspace>
            </main>
          )}
        </div>
        <SettlementBanner />
      </div>
      <AnimatePresence>{!view && <StartOverlay />}</AnimatePresence>
    </div>
  )
}
