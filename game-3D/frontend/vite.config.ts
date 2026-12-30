import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const backendPort = loadEnv('development', '.', 'FJ_').FJ_BACKEND_PORT || '8080'

// 静态资源独立部署，两版共用 /fj/ 下的服务。
export default defineConfig({
  base: '/fj-3d/',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/fj/api': {
        rewrite: path => path.slice(3),
        target: `http://127.0.0.1:${backendPort}`,
        // 保留同源请求的 Host，让 Spring 按浏览器实际 Origin 判断。
        changeOrigin: false,
      },
      '/fj/ws': {
        rewrite: path => path.slice(3),
        target: `ws://127.0.0.1:${backendPort}`,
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
