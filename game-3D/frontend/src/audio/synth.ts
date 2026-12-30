/**
 * 备用音效合成器：运行时生成小型 WAV（22050Hz / 16bit / 单声道的 base64 data URI），
 * 交给 Howler 播放。
 *
 * <p>定位：外部音频素材为主体（见 soundConfig.ts），本合成器保留为备用音效来源——
 * 素材缺失/加载失败时按配置回退到这里的同名 SoundId 配方，回退行为在
 * AudioManager 中记录日志，不会静默替代。</p>
 */

const SAMPLE_RATE = 22050

function encodeWav(samples: Float32Array): string {
  const len = samples.length
  const buffer = new ArrayBuffer(44 + len * 2)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + len * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, len * 2, true)
  let offset = 44
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }
  // 转换为 base64 data URI
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as unknown as number[])
  }
  return 'data:audio/wav;base64,' + btoa(binary)
}

interface NoteSpec {
  /** 频率（Hz）。 */
  freq: number
  /** 开始时间（秒）。 */
  start: number
  /** 时长（秒）。 */
  dur: number
  /** 音量 0~1。 */
  vol?: number
  /** 波形。 */
  wave?: 'sine' | 'saw' | 'square' | 'triangle'
  /** 起音/释音（秒）。 */
  attack?: number
  release?: number
  /** 频率滑动目标。 */
  slideTo?: number
}

interface NoiseSpec {
  start: number
  dur: number
  vol?: number
  /** 低通系数 0~1（越低越闷）。 */
  muffle?: number
  attack?: number
  release?: number
}

function render(specs: { notes?: NoteSpec[]; noise?: NoiseSpec[] }, totalDur: number): string {
  const total = Math.ceil(totalDur * SAMPLE_RATE)
  const out = new Float32Array(total)
  for (const n of specs.notes ?? []) {
    const vol = n.vol ?? 0.5
    const attack = n.attack ?? 0.008
    const release = n.release ?? Math.min(0.12, n.dur / 3)
    const startIdx = Math.floor(n.start * SAMPLE_RATE)
    const len = Math.floor(n.dur * SAMPLE_RATE)
    let phase = 0
    for (let i = 0; i < len && startIdx + i < total; i++) {
      const t = i / SAMPLE_RATE
      const progress = n.slideTo ? (t / n.dur) : 0
      const freq = n.slideTo ? n.freq + (n.slideTo - n.freq) * progress : n.freq
      phase += (2 * Math.PI * freq) / SAMPLE_RATE
      let sample: number
      const p = phase % (2 * Math.PI)
      switch (n.wave) {
        case 'saw': sample = (p / Math.PI) - 1; break
        case 'square': sample = p < Math.PI ? 1 : -1; break
        case 'triangle': sample = 1 - (2 * Math.abs((p / Math.PI) - 1)); break
        default: sample = Math.sin(phase)
      }
      const env =
        Math.min(1, t / attack) *
        Math.min(1, (n.dur - t) / release)
      out[startIdx + i] += sample * vol * env
    }
  }
  let lastNoise = 0
  for (const nz of specs.noise ?? []) {
    const vol = nz.vol ?? 0.4
    const muffle = nz.muffle ?? 0.5
    const attack = nz.attack ?? 0.004
    const release = nz.release ?? Math.min(0.15, nz.dur / 2)
    const startIdx = Math.floor(nz.start * SAMPLE_RATE)
    const len = Math.floor(nz.dur * SAMPLE_RATE)
    for (let i = 0; i < len && startIdx + i < total; i++) {
      const t = i / SAMPLE_RATE
      const white = Math.random() * 2 - 1
      lastNoise = lastNoise * muffle + white * (1 - muffle)
      const env = Math.min(1, t / attack) * Math.min(1, (nz.dur - t) / release)
      out[startIdx + i] += lastNoise * vol * env
    }
  }
  // 软限幅
  for (let i = 0; i < total; i++) {
    out[i] = Math.tanh(out[i] * 1.2) * 0.9
  }
  return encodeWav(out)
}

/**
 * 全部 SoundId 的合成配方（惰性调用：单个音源仅在真正需要回退时才合成，
 * 单次合成只需几毫秒，避免初始化/回退时一次性构建全部造成主线程长阻塞）。
 */
const RECIPES: Record<string, () => string> = {
  // 发牌：短促纸牌摩擦声
  deal: () => render({
    noise: [{ start: 0, dur: 0.11, vol: 0.5, muffle: 0.35, release: 0.08 }],
    notes: [{ freq: 240, start: 0.02, dur: 0.06, vol: 0.12, slideTo: 190 }],
  }, 0.16),

  // 抽牌（玩家 HIT）
  draw: () => render({
    noise: [{ start: 0, dur: 0.13, vol: 0.55, muffle: 0.3, release: 0.09 }],
    notes: [{ freq: 160, start: 0.06, dur: 0.09, vol: 0.3, attack: 0.004, release: 0.06 }],
  }, 0.2),

  // 翻牌：双击
  flip: () => render({
    noise: [
      { start: 0, dur: 0.03, vol: 0.5, muffle: 0.2 },
      { start: 0.07, dur: 0.04, vol: 0.4, muffle: 0.3 },
    ],
    notes: [{ freq: 520, start: 0.07, dur: 0.05, vol: 0.18, wave: 'triangle' }],
  }, 0.16),

  // 停牌印章
  stamp: () => render({
    notes: [{ freq: 110, start: 0, dur: 0.14, vol: 0.6, attack: 0.002, release: 0.1 }],
    noise: [{ start: 0, dur: 0.05, vol: 0.35, muffle: 0.4 }],
  }, 0.2),

  // 玩家爆牌：闷响碎裂
  bust: () => render({
    noise: [{ start: 0, dur: 0.4, vol: 0.45, muffle: 0.85, release: 0.3 }],
    notes: [{ freq: 90, start: 0, dur: 0.45, vol: 0.5, slideTo: 45, release: 0.3 }],
  }, 0.55),

  // 胜利：暖色琶音 + 微光
  win: () => render({
    notes: [
      { freq: 523, start: 0, dur: 0.5, vol: 0.35 },
      { freq: 659, start: 0.1, dur: 0.5, vol: 0.35 },
      { freq: 784, start: 0.2, dur: 0.55, vol: 0.38 },
      { freq: 1047, start: 0.3, dur: 0.7, vol: 0.4 },
      { freq: 1319, start: 0.42, dur: 0.6, vol: 0.22, wave: 'triangle' },
    ],
  }, 1.1),

  // 失败：下行低吼 + 闷击
  lose: () => render({
    notes: [
      { freq: 200, start: 0, dur: 0.55, vol: 0.5, wave: 'saw', slideTo: 55, release: 0.35 },
      { freq: 55, start: 0.08, dur: 0.5, vol: 0.45, release: 0.35 },
    ],
    noise: [{ start: 0.02, dur: 0.3, vol: 0.3, muffle: 0.9, release: 0.25 }],
  }, 0.7),

  // 退款：中性双音
  push: () => render({
    notes: [
      { freq: 440, start: 0, dur: 0.12, vol: 0.3, wave: 'sine' },
      { freq: 440, start: 0.15, dur: 0.18, vol: 0.3, wave: 'sine' },
    ],
  }, 0.4),

  // 五小龙：低鸣 + 五声上行 + 华彩
  fiveDragon: () => render({
    notes: [
      { freq: 65, start: 0, dur: 1.2, vol: 0.4, wave: 'saw', release: 0.5 },
      { freq: 523, start: 0.1, dur: 0.35, vol: 0.3, wave: 'triangle' },
      { freq: 587, start: 0.32, dur: 0.35, vol: 0.3, wave: 'triangle' },
      { freq: 659, start: 0.54, dur: 0.35, vol: 0.32, wave: 'triangle' },
      { freq: 784, start: 0.76, dur: 0.4, vol: 0.34, wave: 'triangle' },
      { freq: 880, start: 0.98, dur: 0.6, vol: 0.38, wave: 'triangle' },
      { freq: 1046, start: 1.1, dur: 0.6, vol: 0.3 },
      { freq: 1318, start: 1.15, dur: 0.5, vol: 0.2, wave: 'triangle' },
    ],
    noise: [{ start: 0.9, dur: 0.6, vol: 0.15, muffle: 0.6, release: 0.4 }],
  }, 1.7),

  // JACK（黑杰克）：钟鸣
  jack: () => render({
    notes: [
      { freq: 880, start: 0, dur: 1.1, vol: 0.4, release: 0.8 },
      { freq: 1760, start: 0, dur: 0.7, vol: 0.2, release: 0.6 },
      { freq: 2637, start: 0.02, dur: 0.4, vol: 0.1, release: 0.35 },
      { freq: 440, start: 0.05, dur: 0.9, vol: 0.25, release: 0.7 },
    ],
  }, 1.2),

  // 庄家揭牌：小调张力渐强
  dealerReveal: () => render({
    notes: [
      { freq: 220, start: 0, dur: 0.8, vol: 0.3, attack: 0.2, release: 0.3 },
      { freq: 261, start: 0.05, dur: 0.8, vol: 0.28, attack: 0.25, release: 0.3 },
      { freq: 329, start: 0.1, dur: 0.85, vol: 0.26, attack: 0.3, release: 0.3 },
      { freq: 110, start: 0, dur: 0.9, vol: 0.3, wave: 'saw', attack: 0.15, release: 0.35 },
    ],
  }, 1.0),

  // 庄家抽牌：更沉的摩擦
  dealerHit: () => render({
    noise: [{ start: 0, dur: 0.14, vol: 0.45, muffle: 0.5, release: 0.1 }],
  }, 0.2),

  // 庄家爆牌：碎裂重击
  dealerBust: () => render({
    noise: [{ start: 0, dur: 0.5, vol: 0.55, muffle: 0.8, release: 0.35 }],
    notes: [
      { freq: 70, start: 0, dur: 0.6, vol: 0.6, slideTo: 35, release: 0.4 },
      { freq: 140, start: 0.1, dur: 0.4, vol: 0.3, wave: 'saw', slideTo: 60 },
    ],
  }, 0.7),

  // 阶段切换：上升风声
  phase: () => render({
    noise: [{ start: 0, dur: 0.45, vol: 0.4, muffle: 0.25, attack: 0.15, release: 0.25 }],
    notes: [{ freq: 180, start: 0.05, dur: 0.4, vol: 0.15, slideTo: 360 }],
  }, 0.55),

  // 超时：急促滴答
  timeout: () => render({
    notes: [
      { freq: 990, start: 0, dur: 0.08, vol: 0.3, wave: 'square' },
      { freq: 990, start: 0.16, dur: 0.08, vol: 0.3, wave: 'square' },
      { freq: 990, start: 0.32, dur: 0.1, vol: 0.34, wave: 'square' },
    ],
  }, 0.5),

  // 高倍率低鸣（循环音）
  hum: () => render({
    notes: [
      { freq: 55, start: 0, dur: 1.6, vol: 0.32, wave: 'sine', attack: 0.4, release: 0.5 },
      { freq: 82.5, start: 0, dur: 1.6, vol: 0.18, wave: 'sine', attack: 0.5, release: 0.5 },
    ],
    noise: [{ start: 0, dur: 1.6, vol: 0.05, muffle: 0.97, attack: 0.5, release: 0.5 }],
  }, 1.6),

  knock: () => render({
    notes: [
      { freq: 176, slideTo: 91, start: 0, dur: 0.17, vol: 0.8, attack: 0.001, release: 0.165 },
      { freq: 405, slideTo: 272, start: 0, dur: 0.065, vol: 0.37, attack: 0.001, release: 0.063 },
    ],
    noise: [{ start: 0, dur: 0.045, vol: 0.48, attack: 0.001, release: 0.043, muffle: 0.55 }],
  }, 0.19),
  sweep: () => render({
    noise: [{ start: 0, dur: 0.44, vol: 0.36, muffle: 0.76, attack: 0.17, release: 0.26 }],
  }, 0.46),

  // 按钮
  click: () => render({
    notes: [{ freq: 660, start: 0, dur: 0.05, vol: 0.2, wave: 'triangle' }],
  }, 0.08),
}

// 倍率增长（tier 影响音高与长度，1~5 级）
const multTier = (tier: number) => {
  const base = 300 * Math.pow(2, tier / 5)
  return render({
    notes: [
      { freq: base, start: 0, dur: 0.12, vol: 0.4, wave: 'triangle' },
      { freq: base * 1.5, start: 0.1, dur: 0.16, vol: 0.45, wave: 'triangle' },
      { freq: base * 0.5, start: 0.05, dur: 0.3, vol: 0.22, wave: 'sine', slideTo: base * 0.8 },
    ],
    noise: tier >= 3 ? [{ start: 0.05, dur: 0.3, vol: 0.12, muffle: 0.85 }] : [],
  }, 0.4)
}
for (let t = 1; t <= 5; t++) RECIPES[`multiplier${t}`] = () => multTier(t)

const synthCache = new Map<string, string>()

/** 合成单个 SoundId 的备用音源（带缓存；未知 SoundId 返回 null）。 */
export function synthSourceFor(id: string): string | null {
  let src = synthCache.get(id)
  if (src === undefined) {
    const recipe = RECIPES[id]
    if (!recipe) return null
    src = recipe()
    synthCache.set(id, src)
  }
  return src
}

/** 所有 SoundId 与其合成配方（一次构建全部；仅诊断/批量场景使用）。 */
export function buildSoundSources(): Record<string, string> {
  const sources: Record<string, string> = {}
  for (const id of Object.keys(RECIPES)) sources[id] = synthSourceFor(id) as string
  return sources
}
