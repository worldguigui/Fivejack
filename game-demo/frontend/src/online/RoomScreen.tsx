import { useOnlineStore } from './store'

const HAND_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12, 14]

/** 房间等待/结算界面：座位、手牌组数偏好、房主开局、退出。 */
export default function RoomScreen() {
  const room = useOnlineStore((s) => s.room)
  const uid = useOnlineStore((s) => s.uid)
  const connected = useOnlineStore((s) => s.connected)
  const setHands = useOnlineStore((s) => s.setHands)
  const startRound = useOnlineStore((s) => s.startRound)
  const leaveRoom = useOnlineStore((s) => s.leaveRoom)

  if (!room) return null
  const isHost = room.hostUid === uid
  const self = room.seats.find((s) => s.uid === uid)
  const dealer = room.seats.find((s) => s.role === 'DEALER')

  return (
    <div className="online-shell">
      <div className="online-top">
        <span className="who">
          <strong>{uid === '' ? '' : '房间'}</strong>
          {!connected && <span className="chip badge-off">连接断开，重连中…</span>}
        </span>
        <button className="btn-danger" onClick={leaveRoom}>
          {room.status === 'PLAYING' ? '离开（本局保留座位）' : '退出房间'}
        </button>
      </div>

      <section className="online-panel">
        <div className="room-id-line">
          房号 <span className="rid">{room.roomId}</span>
          <span style={{ marginLeft: 14, fontSize: 13 }}>
            {room.status === 'WAITING' ? '等待开局' : room.status === 'SETTLED' ? `第 ${room.round} 局已结算` : '对局中'}
            {' · '}底注 {room.baseBet}（仅作结算基数，不预扣） · 庄家决策窗 {room.operationSeconds}s · 第 {Math.max(room.round, 1)} 局
          </span>
        </div>
        <div className="seats">
          {room.seats.map((s) => (
            <div key={s.uid} className={`seat-card${s.online ? '' : ' off'}`}>
              <span className="dot" title={s.online ? '在线' : '离线'} />
              <div className="name">
                {s.uid === room.hostUid && '★ '}
                {s.nickname}
              </div>
              <div className="meta">
                <span className={`role-tag${s.role === 'DEALER' ? ' dealer' : ''}`}>
                  {s.role === 'DEALER' ? '庄家' : '玩家'}
                </span>
                {s.role === 'PLAYER' && <span>{s.handCount} 组</span>}
              </div>
              <div className="meta">筹码 {s.balance}</div>
            </div>
          ))}
          {room.seats.length < (room.allowHumanDealer ? 5 : 5) && room.status === 'WAITING' && (
            <div className="seat-card" style={{ opacity: 0.45, borderStyle: 'dashed' }}>
              <div className="name">空位</div>
              <div className="meta">
                {room.allowHumanDealer && !dealer ? '庄家位空缺' : '等待玩家加入'}
              </div>
            </div>
          )}
        </div>
      </section>

      {room.status !== 'PLAYING' && self?.role === 'PLAYER' && (
        <section className="online-panel">
          <h3>我的手牌组数</h3>
          <div className="chips">
            {HAND_OPTIONS.map((n) => (
              <button
                key={n}
                className={`chip-opt${self.handCount === n ? ' on' : ''}`}
                onClick={() => setHands(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </section>
      )}

      {room.status !== 'PLAYING' && isHost && (
        <section className="online-panel">
          <div className="online-row">
            <button className="btn-gold" onClick={startRound}>
              {room.round === 0 ? '开始游戏' : '再来一局'}
            </button>
            <span style={{ fontSize: 13, color: '#b8ac8d' }}>
              需要至少一名玩家坐桌；庄家与玩家共用账号筹码，结算按双方倍率对称支付（允许负数）
            </span>
          </div>
        </section>
      )}
      {room.status !== 'PLAYING' && !isHost && (
        <section className="online-panel">
          <p style={{ fontSize: 13, color: '#b8ac8d', margin: 0 }}>
            等待房主开局…（断线重连会保留座位；局间断线自动 STAND，局间宽限 60 秒）
          </p>
        </section>
      )}
    </div>
  )
}
