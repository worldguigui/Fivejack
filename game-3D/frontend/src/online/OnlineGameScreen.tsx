import { useEffect, useState } from 'react'
import { AudioManager } from '../audio/AudioManager'
import GameTable from '../table/GameTable'
import { syncAudioSettings, useOnlineStore } from './store'

export default function OnlineGameScreen() {
  const room = useOnlineStore((s) => s.room)
  const game = useOnlineStore((s) => s.display ?? s.game)
  const replaying = useOnlineStore((s) => s.replaying)
  const uid = useOnlineStore((s) => s.uid)
  const balance = useOnlineStore((s) => s.balance)
  const selectedHandId = useOnlineStore((s) => s.selectedHandId)
  const selectHand = useOnlineStore((s) => s.selectHand)
  const hit = useOnlineStore((s) => s.hit)
  const stand = useOnlineStore((s) => s.stand)
  const dealerChoose = useOnlineStore((s) => s.dealerChoose)
  const dealerCompare = useOnlineStore((s) => s.dealerCompare)
  const rematch = useOnlineStore((s) => s.rematch)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)
  const [muted, setMuted] = useState(() => localStorage.getItem('fd-muted') === '1')
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('fd-volume') ?? '0.7'))
  const connected = useOnlineStore((s) => s.connected)
  const latest = useOnlineStore((s) => s.game)
  const notice = useOnlineStore((s) => s.notice)
  const [pending, setPending] = useState<string | null>(null)
  useEffect(() => setPending(null), [notice, connected])
  useEffect(() => {
    if (!pending || !game) return
    if (
      game.newEvents.some(
        (e) =>
          ('handId' in e && e.handId === pending) ||
          (pending === 'dealer' && (e.type === 'DealerDrew' || e.type === 'DealerStood')),
      )
    )
      setPending(null)
  }, [game])
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setPending(null), 5000)
    return () => clearTimeout(timer)
  }, [pending])

  // 进入对局页即把持久化的静音/音量灌入音频引擎（与练习模式 startGame 一致），
  // 保证按钮显示与真实播放状态始终一致——hum 可能在此前已由快照触发。
  useEffect(() => {
    syncAudioSettings()
  }, [])

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    localStorage.setItem('fd-muted', next ? '1' : '0')
    AudioManager.init()
    AudioManager.setMuted(next)
  }

  const changeVolume = (v: number) => {
    setVolume(v)
    localStorage.setItem('fd-volume', String(v))
    AudioManager.init()
    AudioManager.setVolume(v)
  }

  const isHouseViewer = game?.player === null
  const hands = game?.player?.hands
  useEffect(() => {
    if (replaying || !hands || hands.some((h) => h.id === selectedHandId)) return
    selectHand(hands.find((h) => h.status === 'PLAYING')?.id ?? hands[0]?.id ?? null)
  }, [hands, selectedHandId, selectHand, replaying])

  if (!room || !game || !latest) return null
  const dealerName = room.seats.find((s) => s.uid === game.humanDealerId)?.nickname
  const act = (choice: 'HIT' | 'STAND') => {
    if (pending || replaying || game.phase !== latest.phase) return
    if (isHouseViewer) {
      setPending('dealer')
      dealerChoose(choice)
    } else if (selectedHandId) {
      setPending(selectedHandId)
      if (choice === 'HIT') hit(selectedHandId)
      else stand(selectedHandId)
    }
  }
  return (
    <GameTable
      key={game.gameId}
      roomId={room.roomId}
      connected={connected}
      dealer={game.dealer}
      dealerName={dealerName ? '庄家 · ' + dealerName : '庄家'}
      dealerDelta={isHouseViewer ? game.dealer.roundDelta : undefined}
      player={game.player}
      others={game.tablePlayers?.filter((p) => p.id !== uid)}
      phase={game.phase}
      countdown={game.countdown}
      balance={game.player?.balance ?? game.dealer.accountBalance ?? balance}
      busy={!!pending || replaying || !connected || latest.phase !== game.phase}
      selected={selectedHandId}
      select={(id) => {
        AudioManager.play('click')
        selectHand(id)
      }}
      hit={() => act('HIT')}
      stand={() => act('STAND')}
      candidates={isHouseViewer ? game.compareCandidates : []}
      compare={(id) => {
        setPending(id)
        dealerCompare(id)
      }}
      leave={leaveRoom}
      again={rematch}
      muted={muted}
      volume={volume}
      toggleMute={toggleMute}
      setVolume={changeVolume}
    />
  )
}
