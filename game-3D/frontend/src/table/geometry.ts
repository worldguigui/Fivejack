// 右手坐标系，桌面为 y=0，自家坐在 +Z 边。人物、道具和 DOM 手牌共用相机。
export type Point = [number, number, number]
export type Screen = { x: number; y: number; scale: number }
export type Transform = (x: number, y: number, z: number) => Point
export const TAU = Math.PI * 2
export const polar = (angle: number, radius: number, y = 0): Point => [
  Math.sin(angle) * radius,
  y,
  Math.cos(angle) * radius,
]

export function frame([x, y, z]: Point, yaw: number, size = 1): Transform {
  const c = Math.cos(yaw) * size,
    s = Math.sin(yaw) * size
  return (u, v, w) => [x + u * c + w * s, y + size * v, z + w * c - u * s]
}

export function layout(count: number, width: number, height: number) {
  const radius = count === 2 ? 2.55 : count === 3 ? 2.12 : count === 4 ? 3 : 3.35
  const corners: Point[] =
    count === 2
      ? [
          [4.12, 0, radius],
          [4.12, 0, -radius],
          [-4.12, 0, -radius],
          [-4.12, 0, radius],
        ]
      : Array.from({ length: count }, (_, i) =>
          polar(((i + 0.5) * TAU) / count, radius / Math.cos(Math.PI / count)),
        )
  const seats = Array.from({ length: count }, (_, i) => {
    const yaw = (i * TAU) / count
    return frame(polar(yaw, radius), yaw)
  })
  const pitch = count === 2 ? 0.59 : count === 3 ? 0.77 : 0.81
  const distance = count === 2 ? 12 : 15
  const c = Math.cos(pitch),
    s = Math.sin(pitch)
  const unit = Math.min(
    width / (count === 2 ? 9.25 : 10.9),
    height / (count === 2 ? 7.4 : count === 3 ? 8.8 : 10.15),
  )
  const center = height * (count === 3 ? 0.56 : 0.51)
  function project([x, y, z]: Point): Screen {
    const scale = (unit * distance) / (distance - z * c - y * s)
    return { x: width / 2 + scale * x, y: center + scale * (s * z - c * y), scale }
  }
  return { radius, corners, seats, project, width, height, unit, center }
}

export type Layout = ReturnType<typeof layout>
