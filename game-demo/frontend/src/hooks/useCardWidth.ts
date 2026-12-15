import { useLayoutEffect, useState } from 'react'

/**
 * 自适应卡宽：内容工作区一次只展示一组手牌，按视口高度收缩到单组面板可完整容纳。
 * 单人与联机共用。
 */
export function useCardWidth(): number {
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
