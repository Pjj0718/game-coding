import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { loadEnv } from 'vite'
import { openStorage } from './storage'

for (const [key, value] of Object.entries(loadEnv('production', process.cwd(), '')))
  process.env[key] ??= value
const { api } = await import('./api')
const { config } = await import('./agent')
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 4173)
if (host === '0.0.0.0' && !process.env.DATABASE_URL && !process.env.FORMA_DATA)
  throw new Error('托管环境须设置 DATABASE_URL 或显式指定持久化目录 FORMA_DATA')
const db = await openStorage()
const app = api(db)
app.use('/*', serveStatic({ root: './dist' }))
const server = serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(
    `game coding  http://${host}:${info.port}  ·  ${db.kind}`,
    config.enabled ? config.metadata() : '离线模式',
  )
})
for (const event of ['SIGTERM', 'SIGINT'] as const) {
  process.once(event, () => {
    server.close()
    void db.close().finally(() => process.exit(0))
  })
}
