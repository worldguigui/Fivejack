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
      },
    },
  },
})
