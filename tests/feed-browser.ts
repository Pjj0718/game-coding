import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { setTimeout as delay } from 'node:timers/promises'
import type { Game } from '../shared/model'

const titles = Array.from({ length: 8 }, (_, i) => 'game' + i)
const games: Game[] = titles.map((id, i) => ({
  id,
  name: id,
  description: '滑动测试',
  author: '试玩',
  authorId: 'creator',
  aspectRatio: '3:4',
  active: true,
  revision: 1,
  published: new Date(Date.UTC(2026, 1, 20 - i)).toISOString(),
  liked: false,
  likes: i,
  played: null,
  following: false,
  projectId: null,
  favorite: false,
}))
const app = new Hono()
app.get('/api/boot', (c) =>
  c.json({ projects: [], player: { id: 'viewer', nickname: '试玩' }, store: 'PGlite' }),
)
// 故意重复一条，验证推荐和最新都按发布 ID 去重。
app.get('/api/games', (c) => c.json([...games, games[2]]))
app.get('/api/games/:id/play', async (c) => {
  const id = c.req.param('id')
  await delay(480)
  return c.json({
    revision: 1,
    build: {
      css: 'body{background:#ffdf94}',
      code: `
 window.mountForma(function Game(){
   const {rows,loading}=window.require('@platform/sdk').useRecords('level')
   return loading?null:React.createElement('h1',null,'${id} '+rows[0].stage)
 })
 `,
    },
  })
})
app.post('/api/games/:id/data', (c) => c.json([{ stage: 3 }]))
app.post('/api/games/:id/activity', (c) => c.json({ ok: true }))
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const addr = server.address()
if (!addr || typeof addr === 'string') throw Error('测试服务未启动')
const origin = 'http://127.0.0.1:' + addr.port
const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function checkRefill(latest: boolean) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  page.setDefaultTimeout(4500)
  const checks: string[] = []
  const plays: string[] = []
  // 浏览期间又发布了三款作品。第二次列表响应把它们排在前面，并带有重复项。
  await page.route('**/api/games', async (route) => {
    const at = await page.evaluate(() => new URLSearchParams(location.search).get('game') || 'start')
    checks.push(at)
    const json = checks.length === 1 ? games.slice(0, 5) : [...games.slice(5), ...games, games[2]]
    await route.fulfill({ json })
  })
  page.on('request', (req) => {
    if (req.url().endsWith('/play')) plays.push(new URL(req.url()).pathname.split('/').at(-2)!)
  })
  await page.goto(origin + (latest ? '/?page=latest' : '/'))
  const screen = page.locator('.gc-screen:not([inert])')
  const active = screen.locator('.gc-description b')
  await screen.locator('.gc-player.ready').waitFor()
  const seen = [await active.innerText()]
  async function next() {
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(
      (old) => document.querySelector('.gc-screen:not([inert]) .gc-description b')?.textContent !== old,
      seen.at(-1),
    )
    seen.push(await active.innerText())
  }
  await next()
  assert.deepEqual(checks, ['start'])
  await next()
  await page.waitForTimeout(150)
  assert.deepEqual(checks, ['start', seen[2]], '滑到倒数第三款时应检查后续作品')
  assert.equal(plays.length, 8, '未滑到原列表末尾就应预取新游戏')
  while (seen.length < games.length) await next()
  const first = titles.slice(0, 5)
  assert.deepEqual(seen.slice(0, 5), latest ? first : first.reverse())
  assert.deepEqual(new Set(seen), new Set(titles))
  assert.deepEqual(checks, ['start', seen[2], seen[5]], '同一批作品只检查一次')
  assert.equal(plays.length, titles.length)
  assert(await page.locator('[aria-label="下一个游戏"]').isDisabled())
  console.log('PASS', latest ? '最新' : '推荐', '第 3、6 款触发补充，已浏览顺序不变，8 款无重复')
  await page.close()
}
try {
  await checkRefill(false)
  await checkRefill(true)
  const results = []
  for (const scenario of ['推荐', '最新', '最新冷启动']) {
    const latest = scenario !== '推荐'
    const cold = scenario === '最新冷启动'
    const page = await browser.newPage({
      viewport: latest ? { width: 390, height: 844 } : { width: 1280, height: 740 },
      hasTouch: latest,
      isMobile: latest,
    })
    page.setDefaultTimeout(7000)
    const errors: string[] = []
    const loads: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      const hit = new URL(r.url()).pathname.match(/^\/api\/games\/([^/]+)\/play$/)
      if (hit) loads.push(hit[1])
    })
    await page.goto(origin + (latest ? '/?page=latest' : '/'))
    const screen = page.locator('.gc-screen:not([inert])')
    const active = screen.locator('.gc-description b')
    await page.waitForFunction(() => !!document.querySelector('.gc-screen:not([inert]) .gc-player.ready'))
    assert(await page.locator('[aria-label="上一个游戏"]').isDisabled())
    if (!cold) await page.waitForTimeout(1050)
    const preload = loads.slice()
    const order = latest ? titles : [...titles].reverse()
    const seen = [await active.innerText()]
    const waiting: string[] = []
    for (let i = 1; i < titles.length; i++) {
      await page.keyboard.press('ArrowDown')
      await page.waitForFunction(
        (old) => document.querySelector('.gc-screen:not([inert]) .gc-description b')?.textContent !== old,
        seen.at(-1),
      )
      const name = await active.innerText()
      seen.push(name)
      if ((await screen.locator('.gc-player.ready,.gc-player img').count()) === 0) waiting.push(name)
    }
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(360)
    const last = await active.innerText()
    const extra = await screen.locator('.gc-player.ready,.gc-player img').count()
    console.log(
      scenario,
      '预载',
      preload.length,
      '顺序',
      seen.join(','),
      '继续下滑',
      last,
      '加载中',
      waiting.length,
      '请求',
      loads.length,
    )
    assert(await page.locator('[aria-label="下一个游戏"]').isDisabled())
    for (const step of cold ? [] : [-1, -1, 1, 1]) {
      const old = await active.innerText()
      await page.keyboard.press(step > 0 ? 'ArrowDown' : 'ArrowUp')
      const expected = order[order.indexOf(old) + step]
      await screen.getByText(expected, { exact: true }).waitFor()
      assert(await screen.locator('.gc-player.ready,.gc-player img').count(), '快速回看不应等待首帧')
    }
    await screen.locator('.gc-player.ready').waitFor()
    if (!latest) {
      // 画面移动时，按下和松开可能被 Chrome 分发给 iframe 和宿主两个不同的文档。
      const viewport = (await screen.locator('.gc-viewport').boundingBox())!
      const x = viewport.x + viewport.width / 2,
        y = viewport.y + viewport.height / 2
      for (let i = 0; i < 6; i++) {
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x, y + 21, { steps: 8 })
        await page.mouse.up()
        await page.waitForTimeout(350)
        assert.equal(await page.locator('.gc-screen').count(), 1, '松开短滑后不得残留相邻游戏')
        assert.equal(await active.innerText(), last)
      }
    }
    results.push({ order, seen, waiting, last, preload, loads, errors, extra })
    await page.close()
  }
  for (const r of results) {
    assert.deepEqual(r.errors, [])
    assert.deepEqual(r.seen, r.order)
    assert.equal(r.last, r.order.at(-1), '到达末尾不能循环回第一款')
    assert.deepEqual(r.waiting, [], '连续滑动时应命中首帧或可玩的游戏')
    assert(r.extra > 0)
    assert(
      r.order.slice(0, 6).every((id) => r.preload.includes(id)),
      '应预取后续五款',
    )
    assert.equal(r.loads.length, titles.length, '每一款的代码只应取一次')
    assert.equal(new Set(r.loads).size, titles.length)
  }
} finally {
  await browser.close()
  server.close()
}
