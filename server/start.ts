import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import { loadEnv, type ViteDevServer } from 'vite'
import { openStorage } from './storage'

export async function startStudio(development = false) {
  for (const [key, value] of Object.entries(
    loadEnv(development ? 'development' : 'production', process.cwd(), ''),
  ))
    process.env[key] ??= value
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 4186)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 需要是固定的有效端口。')
  if (host === '0.0.0.0' && !process.env.DATABASE_URL && !process.env.FORMA_DATA)
    throw new Error('托管环境须设置 DATABASE_URL 或显式指定持久化目录 FORMA_DATA')

  // 先占用约定端口，避免重复启动时两个服务同时打开同一个 PGlite 数据目录。
  let handle: RequestListener = (_req, res) => {
    res.writeHead(503, { 'Retry-After': '1' }).end('Starting')
  }
  const server = createServer((req, res) => handle(req, res))
  server.listen(port, host)
  try {
    await once(server, 'listening')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
      throw new Error(`端口 ${port} 已被占用，未启动第二个服务。请检查 http://${host}:${port}/`)
    throw error
  }

  let dev: ViteDevServer | undefined
  let db: Awaited<ReturnType<typeof openStorage>> | undefined
  const shutdown = async () => {
    server.close()
    await dev?.close()
    await db?.close()
  }
  try {
    const { api } = await import('./api')
    const { config } = await import('./agent')
    db = await openStorage()
    const app = api(db)
    if (development) {
      const { createServer: createViteServer } = await import('vite')
      dev = await createViteServer({
        server: { middlewareMode: true, host, port, strictPort: true, hmr: { server } },
      })
    } else app.use('/*', serveStatic({ root: './dist' }))
    const hono = getRequestListener(app.fetch, { hostname: host })
    handle = (req, res) => {
      if (dev && !req.url?.startsWith('/api/')) dev.middlewares(req, res)
      else void hono(req, res)
    }
    console.log(
      `game coding  http://${host}:${port}  ·  ${db.kind}`,
      config.enabled ? config.metadata() : '离线模式',
    )
  } catch (error) {
    await shutdown()
    throw error
  }
  for (const event of ['SIGTERM', 'SIGINT'] as const)
    process.once(event, () => void shutdown().finally(() => process.exit(0)))
}
