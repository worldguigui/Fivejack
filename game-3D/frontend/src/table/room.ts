import { frame, polar, TAU, type Point } from './geometry'
import { brass, Painter } from './paint'
import { figure } from './figures'

function chamber(p: Painter) {
  const { width: w, height: h, unit: u, center } = p.scene
  const ctx = p.ctx
  ctx.fillStyle = '#100e10'
  ctx.fillRect(0, 0, w, h)
  // 尖拱窗棂、石柱与壁灯。
  ctx.save()
  ctx.translate(w / 2, center)
  ctx.scale(u, u)
  for (let i = -6; i <= 6; i++) {
    const x = i * 2.8
    ctx.save()
    ctx.translate(x, 0)
    ctx.fillStyle = '#21191a'
    ctx.fillRect(-1.34, -7, 2.68, 7)
    ctx.beginPath()
    ctx.moveTo(-1.09, -0.5)
    ctx.lineTo(-1.09, -3.07)
    ctx.quadraticCurveTo(-1.09, -3.78, 0, -4.42)
    ctx.quadraticCurveTo(1.09, -3.78, 1.09, -3.07)
    ctx.lineTo(1.09, -0.5)
    ctx.closePath()
    const grad = ctx.createLinearGradient(0, -4.1, 0, 0)
    grad.addColorStop(0, '#486564')
    grad.addColorStop(0.65, '#142227')
    grad.addColorStop(1, '#090a0b')
    ctx.fillStyle = grad
    ctx.fill()
    ctx.strokeStyle = '#100f10'
    ctx.lineWidth = 0.12
    ctx.stroke()
    ctx.save()
    ctx.clip()
    for (const dir of [-1, 1]) {
      for (let j = -5; j <= 5; j++) {
        ctx.beginPath()
        ctx.moveTo(j * 0.65, -4.7)
        ctx.lineTo(j * 0.65 + dir * 2.3, -0.36)
        ctx.lineWidth = 0.023
        ctx.stroke()
      }
    }
    ctx.restore()
    ctx.fillStyle = '#110f0f'
    ctx.fillRect(-0.052, -4.45, 0.104, 4)
    ctx.fillRect(-1.2, -2.8, 2.4, 0.09)
    ctx.fillRect(1.24, -7, 0.32, 7)
    ctx.fillStyle = '#44302a'
    ctx.fillRect(1.2, -7, 0.043, 7)
    ctx.fillRect(1.1, -2.49, 0.61, 0.11)
    ctx.fillStyle = '#100c0b'
    ctx.fillRect(-1.46, -1.42, 2.9, 1.48)
    if (Math.abs(i) <= 3) {
      ctx.fillRect(1.18, -2.32, 0.44, 0.07)
      ctx.fillStyle = '#aa6335'
      ctx.fillRect(1.34, -2.67, 0.111, 0.36)
      p.glow(1.4, -2.79, 1.5, '#ed682581')
      p.glow(1.4, -2.79, 0.32, '#ffac35ec')
      p.glow(1.4, -2.8, 0.074, '#fffcdcff', 2.9)
    }
    ctx.restore()
  }
  ctx.restore()
  p.glow(w / 2, center - 1.86 * u, 4 * u, '#e182343b', 0.75)
}

function tabletop(p: Painter) {
  const { corners, radius, unit: u, width: w, center } = p.scene
  const { ctx } = p
  const rim = (inset: number, y: number) =>
    corners.map(([x, , z]): Point => {
      const factor = 1 - inset / radius
      return [x * factor, y, z * factor]
    })
  p.shadow([0, -0.52, 0], 6.8, 0.55)
  for (const v of corners) {
    p.lathe(
      frame([v[0] * 0.9, 0, v[2] * 0.9], 0),
      [
        [-4, 0.16],
        [-0.95, 0.21],
        [-0.66, 0.29],
        [-0.18, 0.27],
      ],
      ['#110c0c', '#221412', '#42241a', '#180f0e'],
    )
  }
  const wood = ['#241210', '#1c100e', '#361f17', '#281512']
  p.bridge(rim(0.09, -0.51), rim(0, -0.29), wood)
  p.bridge(rim(0, -0.29), rim(0, -0.24), brass)
  p.bridge(rim(0, -0.24), rim(0, 0), wood)
  p.bridge(rim(0, 0), rim(0.054, 0.048), brass)
  p.bridge(rim(0.054, 0.048), rim(0.283, 0.048), ['#713821', '#472115', '#68301c', '#89452a', '#542417'])
  p.bridge(rim(0.283, 0.048), rim(0.325, 0), brass)
  for (let i = 0; i < 12; i++)
    p.path(rim(0.07 + i * 0.017, 0.049), null, i % 3 ? '#3811075c' : '#9e593b60', 0.8)
  const g = ctx.createRadialGradient(w / 2, center, 0, w / 2, center, u * 4.3)
  g.addColorStop(0, '#487164')
  g.addColorStop(0.48, '#254e44')
  g.addColorStop(1, '#071918')
  p.path(rim(0.32, 0), g, '#0a1111', 3)
  p.path(rim(0.45, 0), null, '#b69158', 1.3)
  p.path(rim(0.49, 0), null, '#b99e616b', 0.9)
  const circle = (r: number, n = 80) => Array.from({ length: n }, (_, i) => polar((i * TAU) / n, r, 0.008))
  for (const r of [0.51, 0.58, 0.85, 0.89]) p.path(circle(r), null, '#dabb734e', 1.3)
  for (let i = 0; i < 40; i++) {
    const a = (i * TAU) / 40
    p.line([polar(a, 0.605), polar(a, i % 5 ? 0.674 : 0.82)], '#dcc38066', i % 5 ? 1 : 2)
  }
  ctx.save()
  ctx.translate(w / 2, center)
  ctx.scale(u, u * (corners.length === 4 ? 0.62 : 0.72))
  ctx.fillStyle = '#ddbe795e'
  ctx.textAlign = 'center'
  ctx.font = '0.86px Georgia,serif'
  ctx.fillText('♠', 0, 0.26)
  ctx.restore()
}

function props(p: Painter) {
  if (p.scene.seats.length !== 2) return
  for (const s of [-1, 1]) {
    const at = frame([s * 3.02, 0, -1.15], 0)
    p.shadow(at(0, 0, 0), 0.65)
    p.lathe(
      at,
      [
        [0, 0.26],
        [0.06, 0.29],
        [0.16, 0.11],
        [0.28, 0.08],
        [0.3, 0.2],
        [0.36, 0.2],
      ],
      brass,
    )
    p.lathe(
      at,
      [
        [0.36, 0.137],
        [0.91, 0.129],
        [0.97, 0.114],
      ],
      ['#dc9f56', '#c3985c', '#e6b777', '#ffd896', '#bd894f'],
    )
    const { x, y, scale } = p.scene.project(at(0, 1.11, 0))
    p.glow(x, y, scale * 1.6, '#ff892254')
    p.glow(x, y, scale * 0.35, '#ffad2be6')
    p.lathe(
      at,
      [
        [0.99, 0.019],
        [1.073, 0.069],
        [1.22, 0.023],
        [1.29, 0.002],
      ],
      ['#ffe85d', '#fff7cd', '#ffbc27'],
    )
    for (let n = 0; n < 3; n++) {
      const chips = frame([s * (2.63 + n * 0.355), 0, 0.7 - (n % 2) * 0.24], 0)
      p.shadow(chips(0, 0, 0), 0.41)
      for (let j = 0; j < [6, 9, 3][n]; j++) {
        const y = j * 0.047 + 0.01
        const color = n === 1 ? '#982f1c' : '#242124'
        p.lathe(
          chips,
          [
            [y, 0.17],
            [y + 0.043, 0.17],
          ],
          [color, color, '#efd18c', color],
          16,
        )
        if (j === [5, 8, 2][n])
          p.lathe(
            chips,
            [
              [y + 0.044, 0.118],
              [y + 0.048, 0.11],
            ],
            brass,
          )
      }
    }
  }
}

export function room(p: Painter, house: number) {
  chamber(p)
  const seats = p.scene.seats
  const near = (i: number) => seats[i](0, 0, 0)[2] > 0.01
  for (let i = 1; i < seats.length; i++) if (!near(i)) figure(p, i, i === house)
  tabletop(p)
  for (let i = 1; i < seats.length; i++) if (near(i)) figure(p, i, i === house)
  props(p)
  // 胶片颗粒烘进静态层，避免反复采样噪声。
  const tex = document.createElement('canvas')
  tex.width = tex.height = 192
  const tc = tex.getContext('2d')!
  const pixels = tc.createImageData(192, 192)
  let seed = 168
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = seed >> 31 ? 255 : 0
    pixels.data[i + 3] = (seed >>> 20) % 24
  }
  tc.putImageData(pixels, 0, 0)
  p.ctx.fillStyle = p.ctx.createPattern(tex, 'repeat')!
  p.ctx.fillRect(0, 0, p.scene.width, p.scene.height)
}
