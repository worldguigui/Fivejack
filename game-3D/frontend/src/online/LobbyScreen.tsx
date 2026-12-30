import { useEffect, useState } from 'react'
import { session } from '../net/service'
import { api } from '../api/client'
import type { GameRecordView } from '../net/protocol'
import { useOnlineStore } from './store'

const HAND_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12, 14]

/** 大厅：创建房间 / 凭房号加入 / 快速匹配 / 练习模式 / 战绩与排行榜。 */
export default function LobbyScreen({ onPractice }: { onPractice: () => void }) {
  const nickname = useOnlineStore((s) => s.nickname)
  const balance = useOnlineStore((s) => s.balance)
  const connected = useOnlineStore((s) => s.connected)
  const queued = useOnlineStore((s) => s.queued)
  const logout = useOnlineStore((s) => s.logout)
  const createRoom = useOnlineStore((s) => s.createRoom)
  const joinRoom = useOnlineStore((s) => s.joinRoom)
  const joinMatch = useOnlineStore((s) => s.joinMatch)
  const cancelMatch = useOnlineStore((s) => s.cancelMatch)

  const [allowDealer, setAllowDealer] = useState(false)
  const [hands, setHands] = useState(2)
  const [roomId, setRoomId] = useState('')
  const [joinRole, setJoinRole] = useState<'PLAYER' | 'DEALER'>('PLAYER')
  const [matchRole, setMatchRole] = useState<'PLAYER' | 'DEALER'>('PLAYER')
  const [records, setRecords] = useState<GameRecordView[] | null>(null)
  const [board, setBoard] = useState<Array<{ nickname: string; balance: number }> | null>(null)

  // 负筹码提示（仅体验优化）：真正的准入校验在服务端（CHIPS_INSUFFICIENT_FOR_PVP），
  // 余额以 balance.sync 推送的服务端权威值为准；= 0 不受限。
  const negativeBalance = balance < 0
  const pvpBlockedHint = negativeBalance
    ? '筹码为负，暂不能匹配。先去练习模式赢回来吧。'
    : null

  useEffect(() => {
    void api.records(session.token() ?? '')
      .then((r) => setRecords(r.records))
      .catch(() => setRecords([]))
    void api.leaderboard().then((r) => setBoard(r.top)).catch(() => setBoard([]))
  }, [])

  return (
    <div className="online-shell lobby">
      <h1 className="salon">五杰克 <small>FIVE JACK　/　3D</small></h1>
      <div className="online-top">
        <span className="who">
          <strong>{nickname}</strong>
          <span className="chip">筹码 {balance}</span>
          {!connected && <span className="chip badge-off">连接断开，重连中…</span>}
        </span>
        <div className="online-row">
        {(import.meta.env.PROD || import.meta.env.VITE_FLAT_ENTRY) && <a href="/fj/" className="flat-link">平面版</a>}
        <button className="btn-gold" onClick={onPractice}>单人练习</button>
        <button className="btn-danger" onClick={logout}>退出</button></div>
      </div>

      <section className="online-panel">
        <h3>快速匹配</h3>
        {pvpBlockedHint && <p className="pvp-blocked-hint">{pvpBlockedHint}</p>}
        {queued ? (
          <div className="online-row">
            <span style={{ color: 'var(--ui-accent)' }}>
              匹配中（{queued.role === 'DEALER' ? '庄家' : '玩家'}）… 满 5 人立即开局，或等满 3 秒后 2 人即可开局
            </span>
            <button className="btn-ghost" onClick={cancelMatch}>取消</button>
          </div>
        ) : (
          <div className="online-row">
            <span style={{ fontSize: 13 }}>身份：</span>
            {(['PLAYER', 'DEALER'] as const).map((r) => (
              <button key={r} className={`chip-opt${matchRole === r ? ' on' : ''}`} onClick={() => setMatchRole(r)}>
                {r === 'PLAYER' ? '玩家' : '庄家'}
              </button>
            ))}
            {matchRole === 'PLAYER' && (
              <>
                <span style={{ fontSize: 13, marginLeft: 8 }}>手牌组数：</span>
                <div className="chips">
                  {HAND_OPTIONS.map((n) => (
                    <button key={n} className={`chip-opt${hands === n ? ' on' : ''}`} onClick={() => setHands(n)}>
                      {n}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button className="btn-gold" disabled={negativeBalance} onClick={() => joinMatch(matchRole, hands)}>开始匹配</button>
          </div>
        )}
      </section>

      <section className="online-panel">
        <h3>创建房间</h3>
        <div className="online-row">
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={allowDealer} onChange={(e) => setAllowDealer(e.target.checked)} />
            开启真人庄家座位
          </label>
          <span style={{ fontSize: 13 }}>手牌组数：</span>
          <div className="chips">
            {HAND_OPTIONS.map((n) => (
              <button key={n} className={`chip-opt${hands === n ? ' on' : ''}`} onClick={() => setHands(n)}>
                {n}
              </button>
            ))}
          </div>
          <button className="btn-gold" disabled={negativeBalance} onClick={() => createRoom(allowDealer, hands)}>创建</button>
        </div>
      </section>

      <section className="online-panel">
        <h3>加入房间</h3>
        <div className="online-row">
          <input
            className="online-input"
            placeholder="房号（6 位）"
            maxLength={6}
            style={{ textTransform: 'uppercase', letterSpacing: 3, width: 140 }}
            value={roomId}
            onChange={(e) => setRoomId(e.target.value.toUpperCase())}
          />
          {(['PLAYER', 'DEALER'] as const).map((r) => (
            <button key={r} className={`chip-opt${joinRole === r ? ' on' : ''}`} onClick={() => setJoinRole(r)}>
              {r === 'PLAYER' ? '作为玩家' : '作为庄家'}
            </button>
          ))}
          <button
            className="btn-gold"
            disabled={roomId.length < 4 || negativeBalance}
            onClick={() => joinRoom(roomId, joinRole, joinRole === 'DEALER' ? 0 : hands)}
          >
            加入
          </button>
        </div>
      </section>


      <section className="online-panel">
        <h3>我的战绩</h3>
        {records === null ? (
          <p style={{ fontSize: 13, color: 'var(--ui-text-3)' }}>加载中…</p>
        ) : records.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--ui-text-3)' }}>还没有对局记录</p>
        ) : (
          <div className="settle-summary">
            {records.slice(0, 8).map((r) => (
              <div key={r.id} className="line">
                <span>
                  #{r.roomId} · {r.role === 'DEALER' ? '庄家' : `${r.handCount} 组`} ·{' '}
                  {new Date(r.settledMs).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className={`outcome-tag ${r.netProfit > 0 ? 'win' : r.netProfit < 0 ? 'lose' : 'push'}`}>
                  {r.netProfit > 0 ? '+' : ''}{r.netProfit}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="online-panel">
        <h3>排行榜（余额）</h3>
        {board === null ? (
          <p style={{ fontSize: 13, color: 'var(--ui-text-3)' }}>加载中…</p>
        ) : board.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--ui-text-3)' }}>暂无数据</p>
        ) : (
          <div className="settle-summary">
            {board.map((p, i) => (
              <div key={p.nickname + i} className="line">
                <span>{i + 1}. {p.nickname}</span>
                <span>{p.balance}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
