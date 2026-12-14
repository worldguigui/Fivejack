import { memo, useCallback, useEffect, useRef, useState } from 'react'

/**
 * 手牌导航菜单：每组手牌一个入口，点击切换内容工作区展示的手牌。
 *
 * <p>纯展示组件——点的数值、倍率与状态均由调用方按当前观察者权限从服务端
 * 快照构造好再传入，本组件不推导任何游戏信息，避免菜单泄露隐藏信息。</p>
 *
 * <p>窄屏（竖屏）下菜单横向滚动：CSS 负责 scroll-snap 吸附，左右箭头按钮
 * 按一项宽度平滑滚动；到边界时自动禁用。按钮不改变选中态，只移动视窗。</p>
 */
export interface HandNavItem {
  id: string
  /** 菜单标题（如「第 1 组」） */
  label: string
  /** 按现有展示规则生成的点数文案 */
  pointsText: string
  /** 按观察者可见性生成的倍率文案 */
  multiplierText: string
  /** 脱敏后的操作状态文案 */
  statusText: string
  /** 视觉层级 0..5，只用于菜单上克制的风险提示，不是手牌外围特效 */
  tier: number
  selected: boolean
  settled: boolean
  /** 已结算时的结果（按观察者视角给出），用于替代状态文案 */
  outcome?: string | null
}

const OUTCOME_LABELS: Record<string, string> = {
  WIN: '胜',
  LOSE: '负',
  PUSH: '平',
  JACK_WIN: 'JACK',
}

function HandNavImpl({ items, onSelect, title = '手牌列表' }: {
  items: HandNavItem[]
  onSelect: (id: string) => void
  title?: string
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const selectedId = items.find((item) => item.selected)?.id

  const refreshEdges = useCallback(() => {
    const el = listRef.current
    if (!el) return
    setEdges({
      start: el.scrollLeft <= 2,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2,
    })
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    refreshEdges()
    el.addEventListener('scroll', refreshEdges, { passive: true })
    const observer = new ResizeObserver(refreshEdges)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', refreshEdges)
      observer.disconnect()
    }
  }, [refreshEdges, items.length])

  // 选中项变化时把它滚入窄屏视窗（桌面纵向菜单不受影响）
  useEffect(() => {
    const el = listRef.current
    if (!el || !selectedId || !window.matchMedia('(max-width: 640px)').matches) return
    const target = Array.from(el.querySelectorAll<HTMLElement>('.hand-nav-item'))
      .find((node) => node.dataset.handId === selectedId)
    if (!target) return
    const listBox = el.getBoundingClientRect()
    const itemBox = target.getBoundingClientRect()
    // 已经完整可见时不滚动：避免首帧就把第一项居中，左侧箭头应保持禁用
    if (itemBox.left >= listBox.left + 4 && itemBox.right <= listBox.right - 4) return
    const left = el.scrollLeft + (itemBox.left - listBox.left) - (el.clientWidth - target.offsetWidth) / 2
    el.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [selectedId])

  const scrollByPage = (direction: -1 | 1) => {
    const el = listRef.current
    if (!el) return
    const first = el.querySelector<HTMLElement>('.hand-nav-item')
    const gap = parseFloat(getComputedStyle(el).columnGap || '0') || 0
    const step = (first?.offsetWidth ?? 116) + gap
    el.scrollBy({ left: direction * step, behavior: 'smooth' })
  }

  return (
    <nav className="hand-nav" aria-label={title}>
      <div className="hand-nav-title">
        <span>{title}</span>
        <span className="hand-nav-count">{items.length} 组</span>
      </div>
      <div className="hand-nav-list" ref={listRef}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={[
              'hand-nav-item',
              item.selected ? 'is-selected' : '',
              item.settled ? 'is-settled' : '',
            ].filter(Boolean).join(' ')}
            data-hand-id={item.id}
            data-tier={Math.max(0, Math.min(5, item.tier))}
            aria-pressed={item.selected}
            onClick={() => onSelect(item.id)}
          >
            <span className="hn-label">{item.label}</span>
            <span className="hn-facts">
              <span className="hn-points">{item.pointsText}</span>
              <span className="hn-mult">{item.multiplierText}</span>
            </span>
            <span className="hn-status">
              {item.outcome ? (OUTCOME_LABELS[item.outcome] ?? item.outcome) : item.statusText}
            </span>
          </button>
        ))}
      </div>
      {/* 窄屏专用：滑动条左右箭头，到边界自动禁用 */}
      <button
        type="button"
        className="hand-nav-arrow nav-arrow-prev"
        aria-label="向左滑动手牌列表"
        disabled={edges.start}
        onClick={() => scrollByPage(-1)}
      >‹</button>
      <button
        type="button"
        className="hand-nav-arrow nav-arrow-next"
        aria-label="向右滑动手牌列表"
        disabled={edges.end}
        onClick={() => scrollByPage(1)}
      >›</button>
    </nav>
  )
}

export const HandNav = memo(HandNavImpl)
