import assert from 'node:assert/strict'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { chromium } from 'playwright-core'
import { openStorage } from '../server/storage'
import { api } from '../server/api'

const db = await openStorage('', 'memory://')
const app = api(db)
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const a = server.address()
if (!a || typeof a === 'string') throw Error('test server not listening')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.setDefaultTimeout(6000)
const origin = 'http://127.0.0.1:' + a.port
try {
  const headers = { 'x-forma': '1' }
  await page.request.get(origin + '/api/boot', { headers })
  const seeded = await page.request.post(origin + '/api/games/pairs/data', {
    headers,
    data: {
      revision: 1,
      request: { op: 'add', collection: 'puzzles', body: { level: 2, lastMoves: 9 } },
    },
  })
  assert(seeded.ok())
  const operations: string[] = []
  await page.route('**/api/games/pairs/data', async (route) => {
    operations.push(route.request().postDataJSON().request.op)
    await new Promise((r) => setTimeout(r, 500))
    await route.continue().catch(() => {})
  })
  // 让下一款游戏在手势过程中仍处于加载状态，取露出的窄条检测是否为黑块。
  await page.route('**/api/games/tide/play', async (route) => {
    await new Promise((r) => setTimeout(r, 900))
    await route.continue().catch(() => {})
  })
  await page.goto(origin)
  await page.locator('.gc-viewport').waitFor()
  await page.frameLocator('iframe[title="单人游戏"]').getByText('开始游戏').waitFor()
  await page.waitForTimeout(300)
  const box = (await page.locator('.gc-viewport').boundingBox())!
  const x = box.x + box.width / 2,
    y = box.y + box.height * 0.7
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 85, { steps: 3 })
  await page.waitForTimeout(50)
  const bottom = Math.round(box.y + box.height)
  async function sample(top: number) {
    const png = await page.screenshot({
      clip: { x: Math.round(x) - 60, y: Math.round(top), width: 120, height: 45 },
    })
    const dark = await page.evaluate(async (data) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + data
      await img.decode()
      const c = document.createElement('canvas').getContext('2d')!
      c.drawImage(img, 0, 0)
      const p = c.getImageData(0, 0, img.width, img.height).data
      let count = 0
      for (let i = 0; i < p.length; i += 4) if (Math.max(p[i], p[i + 1], p[i + 2]) < 48) count++
      return Math.round((count * 400) / p.length)
    }, png.toString('base64'))
    console.log('滑动时新露出区域的近黑像素', dark + '%')
    if (dark >= 65) await page.screenshot({ path: 'test-results/game/delay.png' })
    assert.ok(dark < 65, '下一款尚未加载时出现整片黑色')
  }
  await sample(bottom - 62)
  await page.mouse.move(x, y - 175, { steps: 4 })
  await page.waitForTimeout(45)
  const entering = (await page.locator('.gc-screen[inert] .gc-viewport').boundingBox())!
  assert(entering.y < 650)
  await sample(entering.y + 16)
  await page.mouse.up()
  await page.frameLocator('iframe[title="单人游戏"]').getByText('开始潜游').waitFor()
  await page.locator('.gc-player.ready').waitFor()
  await page.waitForSelector('.gc-capture', { state: 'detached' })
  assert.deepEqual(operations, ['list'], '滑入前应已只读预加载玩家关卡')
  // 刻意延迟正式实例的启动，让预加载的画面在检查时保持可见。
  await page.route('**/api/games/pairs/play', async (route) => {
    await new Promise((r) => setTimeout(r, 550))
    await route.continue().catch(() => {})
  })
  await page.mouse.move(x, 540)
  await page.mouse.down()
  await page.mouse.move(x, 100, { steps: 6 })
  const first = await page.locator('.gc-screen[inert] .gc-player img').evaluate((img: HTMLImageElement) => {
    const doc = new DOMParser().parseFromString(decodeURIComponent(img.src.split(',')[1]), 'image/svg+xml')
    return {
      header: doc.querySelector('header')?.textContent,
      cards: doc.querySelectorAll('section button').length,
    }
  })
  assert.match(first.header || '', /第 2 关/)
  assert.equal(first.cards, 10)
  await page.mouse.up()
  const game = page.frameLocator('iframe[title="单人游戏"]')
  await game.getByText(/第 2 关/).waitFor()
  await page.locator('.gc-player.ready').waitFor()
  const cards = game.locator('section button')
  assert.equal(await cards.count(), first.cards)
  assert.equal(
    await cards.evaluateAll((nodes) => new Set(nodes.map((b) => b.getBoundingClientRect().top)).size),
    3,
  )
  assert.deepEqual(operations, ['list'], '滑入时应复用预读的数据，不重复读取或写入')
  console.log('PASS 滑动前按玩家存档预加载，首帧与实玩同为第 2 关、10 张牌、3 行')
} finally {
  await browser.close()
  server.close()
  await db.close()
}
