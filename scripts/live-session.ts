import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { chromium, type Page } from 'playwright-core'
import { api } from '../server/api'
import { config } from '../server/model-config'
import { inputTokens } from '../server/agent-context'
import { openStorage } from '../server/storage'

// Optional live fixtures have their own opt-in and total cost guard across all prompts.
export async function liveSession(
  run: (page: Page) => Promise<void>,
  intercept?: (body: string) => Response | undefined,
) {
  if (process.env.FORMA_LIVE_CHECK !== 'yes' || !config.enabled) throw Error('需要明确启用联调并配置密钥')
  const maxCny = 0.45
  let reserved = 0
  const transport: typeof fetch = async (url, init) => {
    if (String(url) !== 'https://api.deepseek.com/chat/completions') throw Error('拒绝未知服务')
    const { messages, tools } = JSON.parse(String(init?.body))
    const injected = intercept?.(messages[1].content)
    if (injected) return injected
    const count = inputTokens(messages[0].content, messages[1].content, tools)
    reserved += config.estimateCost(count, config.maxOutputTokens)
    if (reserved > maxCny) throw Error('已达到联调费用预算')
    console.log('预计输入', count, 'tokens，累计费用预留', reserved.toFixed(3), '元')
    return fetch(url, init)
  }
  const db = await openStorage('', 'memory://')
  const app = api(db, transport)
  app.use('/*', serveStatic({ root: './dist' }))
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
  try {
    await new Promise((r) => server.once('listening', r))
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error()
    const browser = await chromium.launch({ headless: true, channel: 'chrome' })
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(config.timeoutMs)
      await page.goto('http://127.0.0.1:' + addr.port)
      await run(page)
    } finally {
      await browser.close()
    }
  } finally {
    server.close()
    await db.close()
  }
}
