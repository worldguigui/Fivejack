import { describe, expect, it, vi } from 'vitest'
import { layout } from './geometry'
import { beat, gestureFor, onGesture, pose } from './rhythm'
import { createReplayPump } from '../game/replayPump'
import { ambientOfSelected, dealerOutcomeOf, selectedStateOf } from '../game/pressure'

describe('牌桌和座位使用同一三维坐标系', () => {
  it.each([2, 3, 4, 5, 6])('%i 个角色各占一个边中点，本人面向桌心', (count) => {
    const { corners, seats, project, radius } = layout(count, 1280, 800)
    expect(seats).toHaveLength(count)
    expect(corners).toHaveLength(count === 2 ? 4 : count)
    expect(seats[0](0, 0, 0)).toEqual([0, 0, radius])
    expect(project(seats[0](0, 0, -1)).y).toBeLessThan(project(seats[0](0, 0, 0)).y)
    const lengths = corners.map(([x, , z], i) => {
      const [u, , v] = corners[(i + 1) % corners.length]
      return Math.hypot(u - x, v - z)
    })
    if (count === 2) expect(lengths[0]).not.toBeCloseTo(lengths[1])
    else lengths.forEach((len) => expect(len).toBeCloseTo(lengths[0]))
    for (const seat of seats) {
      const [x, , z] = seat(0, 0, 0)
      expect(
        corners.some(([u, , v], i) => {
          const [a, , b] = corners[(i + 1) % corners.length]
          return Math.abs((u + a) / 2 - x) < 1e-7 && Math.abs((v + b) / 2 - z) < 1e-7
        }),
      ).toBe(true)
    }
  })
})

describe('手势时间线', () => {
  it('落指两次，各有一次回弹，第二次落指后留白约一秒', () => {
    expect(pose('hit', beat.first).touch).toBe(1)
    expect(pose('hit', beat.first + 130).touch).toBe(0)
    expect(pose('hit', beat.second).touch).toBe(1)
    expect(beat.deal - beat.second).toBeGreaterThanOrEqual(900)
    expect(pose('hit', beat.deal).reach).toBe(0)
  })
  it('横扫从左至右，超时停牌和开场暗牌不做手势', () => {
    expect(pose('stand', beat.sweep).target).toBeLessThan(0)
    expect(pose('stand', 680).target).toBeGreaterThan(0)
    expect(pose('stand', beat.stop).reach).toBe(0)
    expect(gestureFor({ type: 'HandStood', handId: 'a', byTimeout: true })).toBeUndefined()
    expect(
      gestureFor({ type: 'CardDealt', handId: 'a', ownerId: 'p', card: null, faceUp: false }),
    ).toBeUndefined()
  })
  it('只有落指和留白完成才能出牌，离桌取消待播事件', async () => {
    vi.useFakeTimers()
    const apply = vi.fn(),
      drain = vi.fn(),
      motion = vi.fn()
    const stop = onGesture(motion)
    try {
      const pump = createReplayPump({ apply, drain })
      const hit = { type: 'CardDealt', handId: 'a', ownerId: 'p', card: null, faceUp: true } as const
      pump.enqueue([hit, { type: 'HandStood', handId: 'a', byTimeout: false }])
      expect(motion).toHaveBeenCalledWith({ kind: 'hit', hand: 'a' })
      await vi.advanceTimersByTimeAsync(beat.deal - 1)
      expect(apply).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(apply).toHaveBeenCalledWith(hit)
      await vi.advanceTimersByTimeAsync(300)
      expect(motion).toHaveBeenLastCalledWith({ kind: 'stand', hand: 'a' })
      pump.clear()
      await vi.runAllTimersAsync()
      expect(apply).toHaveBeenCalledTimes(1)
      expect(drain).not.toHaveBeenCalled()
    } finally {
      stop()
      vi.useRealTimers()
    }
  })
})

it('隐藏倍率只按公开张数呈现压迫感，庄家按自身输赢释放或保留', () => {
  const selected = selectedStateOf({
    id: 'a',
    multiplier: null,
    busted: null,
    status: 'STAND',
    result: null,
    settled: false,
    cardCount: 5,
  })
  expect(ambientOfSelected(selected)).toBe(3)
  expect(selected.fiveDragon).toBe(false)
  expect(ambientOfSelected({ ...selected, settled: true, outcome: dealerOutcomeOf('LOSE') })).toBe(0)
  expect(ambientOfSelected({ ...selected, settled: true, outcome: dealerOutcomeOf('WIN') })).toBe(3)
})
