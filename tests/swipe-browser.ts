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
  // 未滑动时三个游戏仍需预读存档，移动端不应同时运行全部游戏来制作封面。
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  })
  try {
    let peak = 0
    mobile.on('frameattached', () => {
      peak = Math.max(peak, mobile.mainFrame().childFrames().length)
    })
    const saves = ['jump', 'tide', 'pairs'].map((id) =>
      mobile.waitForResponse((r) => r.url().endsWith('/api/games/' + id + '/data') && r.ok()),
    )
    await mobile.goto(origin)
    await Promise.all(saves)
    await mobile.locator('.gc-player.ready').waitFor()
    await mobile.locator('.gc-ambient img').waitFor()
    await mobile.waitForSelector('.gc-capture', { state: 'detached' })
    // 跨进程封面 iframe 的移除通知有时晚于 DOM 节点消失。
    if (mobile.mainFrame().childFrames().length > 1)
      await mobile.waitForEvent('framedetached', {
        predicate: () => mobile.mainFrame().childFrames().length === 1,
        timeout: 2000,
      })
    assert(peak <= 2, '手机打开首页时同时运行了 ' + peak + ' 个游戏实例')
    assert.equal(mobile.mainFrame().childFrames().length, 1)
    console.log('PASS 手机首页预读三款存档，实例峰值', peak, '，静置仅保留当前游戏')
  } finally {
    await mobile.close()
  }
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
  let releaseNext!: () => void
  const waitingForDrag = new Promise<void>((resolve) => {
    releaseNext = resolve
  })
  await page.route('**/api/games/tide/play', async (route) => {
    await waitingForDrag
    await route.continue().catch(() => {})
  })
  let pairsLoads = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/api/games/pairs/play')) pairsLoads++
  })
  await page.goto(origin)
  await page.locator('.gc-viewport').waitFor()
  await page.frameLocator('iframe[title="单人游戏"]').getByText('开始游戏').waitFor()
  await page.locator('.gc-player.ready').waitFor()
  await page.locator('.gc-ambient img').waitFor()
  const box = (await page.locator('.gc-viewport').boundingBox())!
  const x = box.x + box.width / 2,
    y = box.y + box.height * 0.7
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 85)
  // 拖动由子页面经消息传递，等到整块取样区域进入视口再截屏。
  const enteringSelector = '.gc-screen[inert] .gc-viewport'
  async function waitForTop(limit: number) {
    await page.waitForFunction(
      ({ selector, limit }) => {
        const view = document.querySelector(selector)
        return view && view.getBoundingClientRect().top <= limit
      },
      { selector: enteringSelector, limit },
    )
    return (await page.locator(enteringSelector).boundingBox())!
  }
  async function sample() {
    // 当前游戏下方还有作者和说明。按相邻游戏的实际视口取样，避免把深色说明栏算成黑帧。
    const entering = await waitForTop(page.viewportSize()!.height - 16 - 45)
    const top = Math.round(entering.y) + 16
    assert(top + 45 <= page.viewportSize()!.height)
    const png = await page.screenshot({
      clip: { x: Math.round(x) - 60, y: top, width: 120, height: 45 },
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
  try {
    await sample()
    await page.mouse.move(x, y - 175)
    const entering = await waitForTop(649)
    assert(entering.y < 650)
    await sample()
  } finally {
    releaseNext()
  }
  await page.mouse.up()
  await page.frameLocator('iframe[title="单人游戏"]').getByText('开始潜游').waitFor()
  await page.locator('.gc-player.ready').waitFor()
  await page.waitForSelector('.gc-capture', { state: 'detached' })
  assert.deepEqual(operations, ['list'], '滑入前应已只读预加载玩家关卡')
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
  assert.equal(pairsLoads, 1, '从预载到切入应只下载一次游戏代码')
  console.log('PASS 滑动前按玩家存档预加载，首帧与实玩同为第 2 关、10 张牌、3 行')
} finally {
  await browser.close()
  server.close()
  await db.close()
}
