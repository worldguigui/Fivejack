import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer, preview } from 'vite'

// 使用已有平面版构建产物，只读挂载。两个入口通过同一主机端口访问同一服务。
export async function startDualServer() {
  process.env.NODE_ENV = 'development'
  const demo = await preview({
    configFile: false,
    base: '/fj/',
    build: { outDir: resolve('../../game-demo/frontend/dist') },
    preview: { port: 5176, host: '127.0.0.1', strictPort: true },
  })
  try {
    const combined = await createServer({
      define: { 'import.meta.env.VITE_FLAT_ENTRY': JSON.stringify('/fj/') },
      cacheDir: 'node_modules/.vite-shared',
      server: {
        port: 5175,
        host: '127.0.0.1',
        strictPort: true,
        proxy: {
          '^/fj/(?!api/|ws)': 'http://127.0.0.1:5176',
        },
      },
    })
    await combined.listen()
    return {
      base: 'http://127.0.0.1:5175',
      async close() {
        await combined.close()
        await demo.close()
      },
    }
  } catch (err) {
    await demo.close()
    throw err
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await startDualServer()
  console.log('平面版', server.base + '/fj/', '3D 版', server.base + '/fj-3d/')
}
