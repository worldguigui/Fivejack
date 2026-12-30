import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { useGameStore } from './game/store'
import { fxBus } from './effects/fxBus'
import './styles/global.css'
import './table/table.css'

// 调试辅助：控制台/自动化脚本可读取 window.__fd，并可触发特效 window.__fx
;(window as unknown as { __fd: unknown }).__fd = useGameStore
;(window as unknown as { __fx: unknown }).__fx = fxBus

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
