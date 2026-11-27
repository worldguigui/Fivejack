/**
 * DOM 锚点注册表：牌桌组件把手牌 / 庄家区域的 DOM 节点注册进来，
 * PixiJS 全屏画布据此定位粒子发射原点，保证特效跟随布局。
 */
const anchors = new Map<string, HTMLElement>()

export function registerAnchor(id: string, el: HTMLElement | null) {
  if (el) {
    anchors.set(id, el)
  } else {
    anchors.delete(id)
  }
}

export interface AnchorRect {
  x: number
  y: number
  w: number
  h: number
}

export function getAnchorRect(id: string): AnchorRect | null {
  const el = anchors.get(id)
  if (!el || !el.isConnected) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

export function anchorCenter(id: string): { x: number; y: number } | null {
  const r = getAnchorRect(id)
  if (!r) return null
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
}
