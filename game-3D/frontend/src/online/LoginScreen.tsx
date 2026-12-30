import { useState } from 'react'
import { Preview } from '../table/Scene'
import { useOnlineStore } from './store'

type Mode = 'guest' | 'register' | 'login'

const MODE_LABEL: Record<Mode, string> = {
  guest: '游客进入',
  register: '注册',
  login: '登录',
}

/** 进入方式三选一：游客（昵称即身份）/ 注册账号 / 账号登录。 */
export default function LoginScreen() {
  const loginGuest = useOnlineStore((s) => s.loginGuest)
  const registerAccount = useOnlineStore((s) => s.registerAccount)
  const loginAccount = useOnlineStore((s) => s.loginAccount)

  const [count,setCount] = useState(2)
  const [mode, setMode] = useState<Mode>('guest')
  const [nickname, setNickname] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const switchMode = (m: Mode) => {
    setMode(m)
    setError('')
  }

  const canSubmit =
    mode === 'guest'
      ? nickname.trim().length > 0
      : mode === 'register'
        ? username.trim().length >= 2 && password.length >= 6
        : username.trim().length >= 2 && password.length > 0

  const submit = async () => {
    if (busy || !canSubmit) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'guest') {
        await loginGuest(nickname.trim())
      } else if (mode === 'register') {
        await registerAccount(username.trim(), password, nickname.trim() || undefined)
      } else {
        await loginAccount(username.trim(), password)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="entry">
      <div className="showcase"><Preview count={count} /></div>
      <div className="entry-content">
        <div className="insignia">♦ <span>F I V E　 J A C K</span> ♦</div>
        <h1>五杰克</h1>
        <div className="byline">3D 联机牌桌</div>
        <div className="login-tabs">
          {(['guest', 'register', 'login'] as Mode[]).map((m) => (
            <button key={m} className={mode === m ? 'on' : ''} onClick={() => switchMode(m)}>
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>

        {mode === 'guest' ? (
          <>
            <p className="login-hint">输入昵称，以游客身份进入。其他人看到的就是这个名字。</p>
            <div className="online-row">
              <input
                className="online-input"
                style={{ flex: 1 }}
                placeholder="昵称（1~16 字）"
                maxLength={16}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
              />
              <button className="btn-gold" disabled={busy || !canSubmit} onClick={() => void submit()}>
                进入大厅
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="login-field">
              <span>用户名</span>
              <input
                className="online-input"
                placeholder="2~16 个字符"
                maxLength={16}
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
              />
            </div>
            <div className="login-field">
              <span>密码</span>
              <input
                className="online-input"
                type="password"
                placeholder={mode === 'register' ? '6~32 个字符' : '密码'}
                maxLength={32}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
              />
            </div>
            {mode === 'register' && (
              <div className="login-field">
                <span>昵称</span>
                <input
                  className="online-input"
                  placeholder="可选，缺省用用户名"
                  maxLength={16}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void submit()}
                />
              </div>
            )}
            <div className="online-row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <button className="btn-gold" disabled={busy || !canSubmit} onClick={() => void submit()}>
                {mode === 'register' ? '注册并进入' : '登录'}
              </button>
            </div>
          </>
        )}

        {error && <p className="login-error">{error}</p>}
      </div>
      <nav className="preview-nav" aria-label="牌桌预览">牌桌预览
        {[2,3,4,5,6].map(n=><button key={n} aria-pressed={n===count} onClick={()=>setCount(n)}>{n}人</button>)}
      </nav>
    </div>
  )
}
