import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 本地开发：前端 5173，/api 与 /ws 代理到 Spring Boot 8080
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:8080',
        ws: true,
        // 后端重启 / 客户端刷新 / 断线重连时被代理的 socket 随两端关闭属正常现象，
        // http-proxy 默认会打印完整堆栈；压缩为一行日志避免开发时刷屏。
        configure: (proxy) => {
          proxy.on('error', (err) => {
            console.warn(`[ws-proxy] 连接中断（后端未启动或连接被重置）: ${err.code ?? err.message}`)
          })
        },
      },
    },
  },
})
