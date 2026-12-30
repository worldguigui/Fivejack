import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import PlayingCard, { CardDefsHost } from '../cards/PlayingCard'
import { AudioManager } from '../audio/AudioManager'
import SettleStamp from '../components/SettleStamp'
import type { CardView, HandSettlementView } from '../game/types'
import { layout, type Layout } from './geometry'
import { Painter } from './paint'
import { room } from './room'
import { arms } from './figures'
import { beat, onGesture, type Gesture } from './rhythm'

export interface Seat {
  name: string
  ids: string[]
  cards: CardView[]
  result?: HandSettlementView | null
  note?: string
  inspect?: () => void
}

function painter(canvas: HTMLCanvasElement, scene: Layout) {
  const ratio = Math.min(devicePixelRatio, 1.5, 2200 / scene.width)
  canvas.width = Math.round(scene.width * ratio)
  canvas.height = Math.round(scene.height * ratio)
  const ctx = canvas.getContext('2d')!
  ctx.scale(ratio, ratio)
  return new Painter(ctx, scene)
}

function Figures({ scene, house, seats }: { scene: Layout; house: number; seats: Seat[] }) {
  const back = useRef<HTMLCanvasElement>(null)
  const front = useRef<HTMLCanvasElement>(null)
  const roster = useRef(seats)
  roster.current = seats
  useLayoutEffect(() => {
    room(painter(back.current!, scene), house)
    const p = painter(front.current!, scene)
    const motions = new Map<number, { kind: Gesture['kind']; start: number; elapsed: number }>()
    let raf = 0
    function draw() {
      raf = 0
      const now = performance.now()
      p.ctx.clearRect(0, 0, scene.width, scene.height)
      for (let i = scene.seats.length - 1; i >= 0; i--) {
        const m = motions.get(i)
        if (!m) {
          arms(p, i)
          continue
        }
        const ms = now - m.start
        const crossed = (t: number) => m.elapsed < t && ms >= t && ms - t < 175
        const volume = i === 0 ? 1 : 0.53
        if (m.kind === 'hit') {
          if (crossed(beat.first)) AudioManager.play('knock', { volume: volume * 0.78 })
          if (crossed(beat.second)) AudioManager.play('knock', { volume })
        } else if (crossed(beat.sweep)) AudioManager.play('sweep', { volume })
        arms(p, i, { kind: m.kind, ms })
        m.elapsed = ms
        if (ms >= (m.kind === 'hit' ? 1120 : beat.stop)) motions.delete(i)
      }
      if (motions.size) raf = requestAnimationFrame(draw)
    }
    draw()
    const stop = onGesture(({ hand, kind }) => {
      const i = roster.current.findIndex((s) => s.ids.includes(hand))
      if (i < 0) return
      motions.set(i, { kind, start: performance.now(), elapsed: 0 })
      if (!raf) raf = requestAnimationFrame(draw)
    })
    return () => {
      stop()
      cancelAnimationFrame(raf)
    }
  }, [scene, house])
  return (
    <>
      <canvas className="chamber" ref={back} aria-hidden />
      <canvas className="fingers" ref={front} aria-hidden />
    </>
  )
}

export default function Scene({
  seats,
  house,
  tier = 0,
  gold = false,
  preview = false,
}: {
  seats: Seat[]
  house: number
  tier?: number
  gold?: boolean
  preview?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState([0, 0])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize([entry.contentRect.width, entry.contentRect.height]),
    )
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])
  const scene = useMemo(() => layout(seats.length, size[0], size[1]), [seats.length, size])
  const { width, height, unit, project } = scene
  const deck = project(seats.length === 3 ? [0, 0.1, -1.91] : [seats.length === 2 ? 1.88 : 0.81, 0.1, -0.28])
  return (
    <div
      ref={container}
      className={'scene' + (gold ? ' gilded' : '')}
      data-seats={seats.length}
      data-tier={tier}
      style={{ '--pressure': tier / 3 } as CSSProperties}
    >
      <CardDefsHost />
      {width > 0 && (
        <>
          <Figures scene={scene} house={house} seats={seats} />
          {seats.length === 2 &&
            [-1, 1].map((side) => {
              const flame = project([side * 3.02, 1.11, -1.15])
              return (
                <i
                  key={side}
                  className="candlelight"
                  style={{
                    left: flame.x,
                    top: flame.y,
                    width: unit * 1.9,
                    animationDelay: side * 0.34 + 's',
                  }}
                />
              )
            })}
          <div className="dust" />
          <div className="gloom" />
          <div className="shoe" style={{ left: deck.x, top: deck.y, width: unit * 0.54 }} />
          {seats.map((seat, i) => {
            const own = i === 0
            const at = scene.seats[i]
            const pos = project(at(0, 0.05, own ? -0.82 : -1.08))
            const big = own || i === house
            const cardW = own
              ? Math.min(width / 5.1, height * 0.146, Math.max(unit * 0.99, Math.min(height * 0.119, 85)))
              : Math.min(width / (big ? 8 : 11), Math.max(big ? 33 : 26, pos.scale * (big ? 0.66 : 0.55)))
            const gap = cardW * (seat.cards.length > 3 ? 0.52 : 0.75)
            const top = own ? Math.min(pos.y, height - Math.min(164, height * 0.21) - cardW * 0.6) : pos.y
            const tagTop = seats.length === 2 ? top + cardW * 0.58 + 19 : top - cardW * 0.56 - 21
            const tagX = seats.length === 2 ? pos.x : width / 2 + (pos.x - width / 2) * 1.23
            return (
              <Fragment key={i}>
                {!own && !preview && (
                  <button
                    type="button"
                    className={'seat-label' + (i === house ? ' house' : '')}
                    disabled={!seat.inspect}
                    style={{ left: tagX, top: tagTop }}
                    title={seat.name + ' · ' + seat.note}
                    onClick={seat.inspect}
                  >
                    <b>{seat.name}</b>
                    {seat.note && <span>{seat.note}</span>}
                  </button>
                )}
                <div className={own ? 'at-seat own' : 'at-seat'} style={{ left: pos.x, top }}>
                  {own && <SettleStamp result={seat.result ?? null} withAmount={false} />}
                  <div className="spread" style={{ '--card-w': cardW + 'px' } as CSSProperties}>
                    {seat.cards.map((card, k) => {
                      const offset = k - (seat.cards.length - 1) / 2
                      return (
                        <div
                          key={k}
                          className="in-hand"
                          style={{
                            left: offset * gap,
                            top: offset * offset * cardW * 0.035,
                            rotate: offset * (own ? 7 : 5) + 'deg',
                          }}
                        >
                          <PlayingCard
                            card={card}
                            from={{ x: deck.x - pos.x - offset * gap, y: deck.y - top, rotate: -22 }}
                          />
                        </div>
                      )
                    })}
                  </div>
                </div>
              </Fragment>
            )
          })}
        </>
      )}
    </div>
  )
}

const hidden: CardView = { rank: null, suit: null, faceUp: false }

export function Preview({ count = 2 }: { count?: number }) {
  const house = Math.floor(count / 2)
  const seats = Array.from(
    { length: count },
    (_, i): Seat => ({
      name: '',
      ids: [i === house ? 'dealer' : String(i)],
      cards: i
        ? [hidden, hidden]
        : [
            { rank: 'ACE', suit: 'SPADES', faceUp: true },
            { rank: 'JACK', suit: 'HEARTS', faceUp: true },
          ],
    }),
  )
  return <Scene seats={seats} house={house} preview />
}
