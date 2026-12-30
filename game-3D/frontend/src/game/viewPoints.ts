import type { CardView, DisplayCard } from './types'

/** 展示用点数估算（回放动画期间使用，回放结束后以服务端快照为准）。
 *  与后端 HandValueCalculator 同一套自适应规则：A=1/11、王=0/10，弹性 +10 直到不超过爆牌线。 */
const TEN_VALUE = new Set(['TEN', 'JACK', 'QUEEN', 'KING'])
const FACE_VALUE: Record<string, number> = {
  TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9,
}

function basePoints(cards: (DisplayCard | CardView)[]): { total: number; flexible: number } {
  let total = 0
  let flexible = 0
  for (const c of cards) {
    if (!c.faceUp || !c.rank) continue
    if (c.rank === 'ACE') {
      total += 1
      flexible++
    } else if (c.rank === 'JOKER_SMALL' || c.rank === 'JOKER_BIG') {
      total += 0
      flexible++
    } else if (TEN_VALUE.has(c.rank)) {
      total += 10
    } else {
      total += FACE_VALUE[c.rank] ?? 0
    }
  }
  return { total, flexible }
}

/** 手牌点数估算（只计明牌；联机回放与练习模式共用）。 */
export function handPoints(cards: (DisplayCard | CardView)[], bustLimit: number): number {
  const { total, flexible } = basePoints(cards)
  let value = total
  let remaining = flexible
  while (remaining > 0 && value + 10 <= bustLimit) {
    value += 10
    remaining--
  }
  return value
}
