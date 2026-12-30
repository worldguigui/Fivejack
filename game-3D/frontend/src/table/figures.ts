import { frame, type Point, type Transform } from './geometry'
import { brass, Painter, wool } from './paint'
import { pose, type Gesture } from './rhythm'

const silk = [
  '#5f1513',
  '#380f10',
  '#23090a',
  '#601513',
  '#260908',
  '#9a3321',
  '#b43e2a',
  '#661818',
  '#39100c',
  '#801f18',
]
const ivory = [
  '#b38555',
  '#735938',
  '#382c23',
  '#4a362a',
  '#735338',
  '#b28959',
  '#ffdda1',
  '#ebc397',
  '#b79163',
  '#deb783',
]
const glove = ['#7d5036', '#4d3023', '#2a1917', '#140e10', '#1f1614', '#35221b', '#684332', '#a1704b']
const leather = ['#312827', '#1d181b', '#0c0d10', '#09080b', '#0d0e10', '#201a1b', '#453335', '#554441']

export function figure(p: Painter, index: number, dealer: boolean) {
  const { seats } = p.scene
  const yaw = (index * Math.PI * 2) / seats.length
  // 侧座向桌内微微侧脸。
  const side = Math.sin(yaw)
  const body = frame(seats[index](0, 0, 0.46), yaw, dealer ? 1 : 0.86)
  const face = frame(body(0, 1.68, -0.22), yaw + side * 0.46, dealer ? 1 : 0.87)
  const coat = dealer
    ? wool
    : index % 2
      ? ['#2b2726', '#211b1b', '#120d0d', '#171415', '#373330', '#4c4233']
      : wool
  const tri = (at: Transform, color: string, ...points: Point[]) =>
    p.path(
      points.map((v) => at(...v)),
      color,
    )
  // 椅背、肩、翻领、衬衣和领结
  p.lathe(
    frame(body(0, 0, 0.46), yaw),
    [
      [-0.9, 0.82, 0.16],
      [1.28, 0.86, 0.19],
      [1.6, 0.56, 0.12],
    ],
    ['#281611', '#100d0c', '#351e15'],
  )
  p.lathe(
    body,
    [
      [-0.88, 0.76, 0.46],
      [0.71, 0.94, 0.46],
      [1.03, 0.84, 0.38],
      [1.22, 0.39, 0.31],
    ],
    coat,
  )
  tri(body, '#c3a37a', [-0.4, 1.16, -0.31], [0.4, 1.16, -0.31], [0, 0.25, -0.49])
  for (const s of [-1, 1]) {
    p.limb(body(s * 0.78, 0.86, 0), body(s * 1.14, 0.22, -0.48), 0.255, 0.226, coat)
    tri(
      body,
      s === 1 ? '#4c3d34' : '#30272a',
      [s * 0.44, 1.21, -0.29],
      [s * 0.72, 0.95, -0.34],
      [s * 0.43, 0.82, -0.43],
      [s * 0.54, 0.7, -0.39],
      [0, 0.1, -0.5],
    )
    p.line([body(s * 0.44, 1.21, -0.3), body(0, 0.1, -0.51)], '#ad8058', 1.1)
    tri(
      body,
      s === 1 ? '#a12a1b' : '#741b17',
      [s * 0.25, 1.16, -0.42],
      [s * 0.26, 0.91, -0.46],
      [0, 1.02, -0.5],
    )
    tri(body, '#481313', [s * 0.26, 0.91, -0.46], [s * 0.17, 1.02, -0.53], [0, 1.02, -0.5])
  }
  p.lathe(
    frame(body(0, 1, -0.5), yaw),
    [
      [-0.05, 0.055],
      [0.06, 0.065],
    ],
    brass,
    6,
  )
  // 棱面面具，眼窝和中央鼻梁。
  p.lathe(
    face,
    [
      [-0.48, 0.145, 0.17, -0.16],
      [-0.2, 0.332, 0.315, -0.05],
      [0.16, 0.385, 0.37],
      [0.44, 0.345, 0.3],
    ],
    dealer ? ivory : coat,
  )
  const mask = dealer ? '#f9d698' : '#9b6745'
  for (const s of [-1, 1]) {
    tri(
      face,
      s > 0 ? mask : '#966643',
      [0, 0.22, -0.38],
      [s * 0.34, 0.12, -0.18],
      [s * 0.27, -0.23, -0.23],
      [0, -0.46, -0.34],
    )
    tri(
      face,
      '#100c0c',
      [s * 0.04, 0.02, -0.4],
      [s * 0.32, 0.105, -0.24],
      [s * 0.248, -0.107, -0.305],
      [s * 0.125, -0.12, -0.41],
    )
    tri(face, '#45281f', [s * 0.125, -0.12, -0.41], [s * 0.21, -0.095, -0.36], [s * 0.16, -0.262, -0.34])
    tri(face, s > 0 ? '#ffe4b1' : '#69402c', [0, 0.07, -0.4], [s * 0.095, -0.17, -0.37], [0, -0.29, -0.54])
    const eye = p.scene.project(face(s * 0.176, -0.035, -0.385))
    p.glow(eye.x, eye.y, eye.scale * 0.134, '#ff4400b8')
    p.glow(eye.x, eye.y, eye.scale * 0.04, '#fff7a7ff', 1.45)
  }
  tri(face, '#361410', [-0.115, -0.29, -0.34], [0, -0.352, -0.37], [0.115, -0.29, -0.34], [0, -0.405, -0.34])
  // 宽檐帽、酒红缎带和黄铜徽章
  const hat = frame(face(0, 0.22, 0.07), yaw)
  p.lathe(
    hat,
    [
      [0, 0.69, 0.59],
      [0.055, 0.72, 0.62],
    ],
    ['#372720', '#1c1818', '#100f10', '#282427', '#70563e'],
    16,
  )
  p.lathe(
    hat,
    [
      [0.05, 0.442],
      [dealer ? 0.53 : 0.28, 0.397],
      [dealer ? 0.56 : 0.34, 0.35],
    ],
    wool,
  )
  p.lathe(
    hat,
    [
      [0.062, 0.451],
      [0.193, 0.441],
    ],
    dealer ? silk : coat,
  )
  if (dealer)
    tri(hat, '#f3c678', [0, 0.223, -0.45], [0.072, 0.133, -0.45], [0, 0.049, -0.45], [-0.072, 0.133, -0.45])
}

export function arms(p: Painter, i: number, motion?: { kind: Gesture['kind']; ms: number }) {
  const seat = p.scene.seats[i]
  const yaw = (i * 2 * Math.PI) / p.scene.seats.length
  const self = i === 0
  const handSize = self ? 1.18 : 0.81
  for (const s of [-1, 1]) {
    const { reach, touch, target } =
      s === 1 && motion ? pose(motion.kind, motion.ms) : { reach: 0, touch: 0, target: 0 }
    const spread = self ? 1.78 : 1.05
    const u = s * spread * (1 - reach) + target * reach
    const v = (self ? 0.45 : -0.27) - reach * (self ? 1.83 : 0.98)
    const height = 0.16 + reach * 0.27 - touch * 0.195
    const wrist = seat(u, height, v)
    const hand = frame(wrist, yaw + s * (0.43 + reach * 0.21), handSize)
    const elbow = seat(
      s * (self ? 2.95 - reach * 1.12 : 1.14),
      self ? -0.17 : 0.23,
      self ? 2.65 - reach * 1.12 : 0.07,
    )
    const material = self ? glove : leather
    p.shadow(seat(u, 0, v - 0.42), self ? 0.98 : 0.56, 0.58)
    p.limb(elbow, hand(0, 0, 0.1), self ? 0.4 : 0.24, 0.194 * handSize, wool)
    p.limb(hand(0, 0, 0.21), hand(0, 0, 0.05), 0.188 * handSize, 0.177 * handSize, ivory, 0.8)
    p.limb(hand(0, 0, 0.09), hand(0, 0, 0), 0.176 * handSize, 0.17 * handSize, brass, 0.8)
    // 四指指根、指节及末节，食指与中指向前并拢，无名指与小指内扣。
    for (let j = 3; j >= 0; j--) {
      const curl = j > 1 ? reach : 0
      const x = s * (j - 1.5) * 0.102
      const len = [0.405, 0.417, 0.37, 0.283][j] * (1 - 0.49 * curl)
      const y = (0.066 + reach * 0.112) * (1 - touch)
      const knuckle = hand(x, 0.024, -0.378)
      const joint = hand(x * 1.06, 0.028 - curl * 0.098 - touch * 0.06, -0.389 - len * 0.54)
      const tip = hand(x * (1.23 - 0.25 * reach), (0.041 - height + y) / handSize + 0.07 * curl, -0.398 - len)
      const r = (j === 3 ? 0.045 : 0.055) * handSize
      p.limb(knuckle, joint, r, r * 0.92, material)
      p.limb(joint, tip, r * 0.92, r * 0.69, material)
      if (j === 2) p.limb(hand(x, 0.018, -0.42), hand(x, 0.012, -0.471), r * 1.03, r * 1.04, brass)
    }
    const thumb = hand(-s * (0.303 - reach * 0.053), -0.032, -0.289)
    p.limb(hand(-s * 0.1, 0, -0.104), thumb, 0.107 * handSize, 0.079 * handSize, material)
    p.limb(
      thumb,
      hand(-s * (0.35 - 0.17 * reach), -0.078, -0.465),
      0.08 * handSize,
      0.056 * handSize,
      material,
    )
    p.limb(wrist, hand(0, 0.01, -0.23), 0.155 * handSize, 0.218 * handSize, material, 0.61)
    p.limb(hand(0, 0.01, -0.23), hand(0, 0.017, -0.391), 0.218 * handSize, 0.201 * handSize, material, 0.54)
    for (const x of [-0.09, 0, 0.09])
      p.line([hand(x * 0.55, 0.103, -0.085), hand(x, 0.135, -0.33)], '#2c1815', 1.3)
  }
}
