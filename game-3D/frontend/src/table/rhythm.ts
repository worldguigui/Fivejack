import type { GameEvent } from '../game/types'

export const beat = { first: 330, second: 595, deal: 1510, sweep: 295, stop: 920 }
export type Gesture = { hand: string; kind: 'hit' | 'stand' }

export function gestureFor(event: GameEvent): Gesture | undefined {
  switch (event.type) {
    case 'CardDealt':
      return event.faceUp ? { hand: event.handId, kind: 'hit' } : undefined
    case 'HandStood':
      return event.byTimeout ? undefined : { hand: event.handId, kind: 'stand' }
    case 'DealerDrew':
      return { hand: 'dealer', kind: 'hit' }
    case 'DealerStood':
      return { hand: 'dealer', kind: 'stand' }
  }
}

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

// 两次落指各有独立的下击与回弹。横扫先伸到左侧，再擦过手牌前方。
export function pose(kind: Gesture['kind'], ms: number) {
  const hit = kind === 'hit'
  const reach = ease(ms / 280) * (1 - ease((ms - (hit ? 680 : 705)) / (hit ? 435 : 215)))
  const tap = (time: number) => (ms < time ? ease((ms - time + 110) / 110) : 1 - ease((ms - time) / 123))
  const touch = hit
    ? tap(beat.first) + tap(beat.second)
    : ease((ms - 210) / 95) * (1 - ease((ms - 620) / 120))
  const target = hit ? 0.37 : -0.94 + 2.05 * ease((ms - beat.sweep) / 405)
  return { reach, touch, target }
}

type Listener = (gesture: Gesture) => void
const listeners = new Set<Listener>()
export function onGesture(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function signal(gesture: Gesture) {
  listeners.forEach((listener) => listener(gesture))
  return gesture.kind === 'hit' ? beat.deal : beat.stop
}
