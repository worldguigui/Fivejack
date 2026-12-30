import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import './styles/online.css'
import PracticeApp from './PracticeApp'
import LoginScreen from './online/LoginScreen'
import LobbyScreen from './online/LobbyScreen'
import RoomScreen from './online/RoomScreen'
import OnlineGameScreen from './online/OnlineGameScreen'
import { bindNavigator, hasToken, useOnlineStore } from './online/store'

/**
 * 应用入口：react-router 路由表（/ 登录 → /lobby 大厅 → /room 房间 → /game 对局，
 * /practice 练习模式）。联机状态在 online/store（推送时经 bindNavigator 同步路由）；
 * 练习状态在 game/store，两者互不干扰。
 */
export default function App() {
  const ready = useOnlineStore((s) => s.ready)
  const notice = useOnlineStore((s) => s.notice)
  const bootstrap = useOnlineStore((s) => s.bootstrap)
  const [showNotice, setShowNotice] = useState(false)

  useEffect(() => {
    bootstrap()
  }, [bootstrap])

  // 通知条：3 秒自动消失
  useEffect(() => {
    if (!notice) return
    setShowNotice(true)
    const t = window.setTimeout(() => setShowNotice(false), 3000)
    return () => window.clearTimeout(t)
  }, [notice])

  if (!ready) return <div className="online-shell" />

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <RouterBridge />
      <AnimatePresence>
        {showNotice && notice && (
          <motion.div
            key={notice.seq}
            className="notice-toast"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
          >
            {notice.text}
          </motion.div>
        )}
      </AnimatePresence>

      <Routes>
        <Route path="/" element={hasToken() ? <Navigate to="/lobby" replace /> : <LoginScreen />} />
        <Route
          path="/lobby"
          element={
            <RequireAuth>
              <LobbyRoute />
            </RequireAuth>
          }
        />
        <Route
          path="/room"
          element={
            <RequireAuth>
              <RoomRoute />
            </RequireAuth>
          }
        />
        <Route
          path="/game"
          element={
            <RequireAuth>
              <GameRoute />
            </RequireAuth>
          }
        />
        <Route
          path="/practice"
          element={
            <RequireAuth>
              <PracticeRoute />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

/** 把 router 的 navigate 绑给 store；练习模式全屏锁滚动，其余页面允许滚动。 */
function RouterBridge() {
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    bindNavigator(navigate)
    return () => bindNavigator(null)
  }, [navigate])

  useEffect(() => {
    document.body.classList.toggle('body-scroll', !['/practice', '/game'].includes(location.pathname))
    return () => document.body.classList.remove('body-scroll')
  }, [location.pathname])

  return null
}

function RequireAuth({ children }: { children: ReactElement }) {
  return hasToken() ? children : <Navigate to="/" replace />
}

function LobbyRoute() {
  const navigate = useNavigate()
  return <LobbyScreen onPractice={() => navigate('/practice')} />
}

/** 无房间数据（刷新/直接输 URL）时回大厅；重连后服务端推送会再带回来。 */
function RoomRoute() {
  const room = useOnlineStore((s) => s.room)
  return room ? <RoomScreen /> : <Navigate to="/lobby" replace />
}

function GameRoute() {
  const room = useOnlineStore((s) => s.room)
  const game = useOnlineStore((s) => s.game)
  if (!room) return <Navigate to="/lobby" replace />
  return game ? <OnlineGameScreen /> : <Navigate to="/room" replace />
}

function PracticeRoute() {
  const navigate = useNavigate()
  return <PracticeApp onExit={() => navigate('/lobby')} />
}
