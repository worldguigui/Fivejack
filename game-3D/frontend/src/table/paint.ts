import { TAU, type Point, type Layout, type Transform } from './geometry'

export type Paint = string | CanvasGradient | CanvasPattern

// 同一部件的相邻截面连接成棱台。按相机深度绘制侧面，静物只在换桌或调整窗口时绘制。
export class Painter {
  constructor(
    public ctx: CanvasRenderingContext2D,
    public scene: Layout,
  ) {}

  path(points: Point[], fill: Paint | null, stroke?: string, width = 1, close = true) {
    const ctx = this.ctx
    ctx.beginPath()
    points.forEach((p) => {
      const { x, y } = this.scene.project(p)
      ctx.lineTo(x, y)
    })
    if (close) ctx.closePath()
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = width
      ctx.stroke()
    }
  }

  line(points: Point[], color: string, width = 1) {
    this.path(points, null, color, width, false)
  }

  glow(x: number, y: number, size: number, color: string, squash = 1) {
    const ctx = this.ctx
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(1, squash)
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, size)
    light.addColorStop(0, color)
    light.addColorStop(1, color.slice(0, 7) + '00')
    ctx.fillStyle = light
    ctx.fillRect(-size, -size, size * 2, size * 2)
    ctx.restore()
  }

  shadow(point: Point, radius: number, squash = 0.5) {
    const p = this.scene.project(point)
    this.glow(p.x, p.y, p.scale * radius, '#040302e8', squash)
  }

  bridge(a: Point[], b: Point[], colors: string[]) {
    const faces = a.map((p, i) => {
      const j = (i + 1) % a.length
      const poly = [p, a[j], b[j], b[i]]
      return { poly, depth: this.scene.project(p).scale + this.scene.project(a[j]).scale, i }
    })
    faces.sort((u, v) => u.depth - v.depth)
    for (const f of faces) {
      const tone = colors[f.i % colors.length]
      this.path(f.poly, tone, tone, 0.52)
    }
  }

  lathe(at: Transform, rings: number[][], colors: string[], sides = 10) {
    let prev: Point[] = []
    for (const [y, rx, rz = rx, z = 0] of rings) {
      const ring = Array.from({ length: sides }, (_, i) => {
        const a = ((i + 0.5) * TAU) / sides
        return at(Math.sin(a) * rx, y, Math.cos(a) * rz + z)
      })
      if (prev.length) this.bridge(prev, ring, colors)
      prev = ring
    }
    this.path(prev, colors[1] ?? colors[0])
  }

  // 椭圆截面沿骨骼首尾生成，手指的关节独立弯曲。
  limb(a: Point, b: Point, r: number, end: number, colors: string[], flat = 1) {
    const yaw = Math.atan2(b[0] - a[0], b[2] - a[2])
    const ring = ([x, y, z]: Point, radius: number) =>
      Array.from({ length: 8 }, (_, i): Point => {
        const t = ((i + 0.5) * TAU) / 8
        const side = radius * Math.sin(t)
        return [x + side * Math.cos(yaw), y + radius * flat * Math.cos(t), z - side * Math.sin(yaw)]
      })
    const near = ring(b, end)
    this.bridge(ring(a, r), near, colors)
    if (this.scene.project(b).scale >= this.scene.project(a).scale) this.path(near, colors[2])
  }
}

export const brass = [
  '#573017',
  '#9b602e',
  '#362014',
  '#e8b969',
  '#744122',
  '#fbd892',
  '#99612f',
  '#63391b',
  '#d6a154',
  '#87522a',
]
export const wool = [
  '#262427',
  '#151418',
  '#0a0c11',
  '#181619',
  '#111015',
  '#252329',
  '#403636',
  '#252128',
  '#101115',
  '#211f23',
]
