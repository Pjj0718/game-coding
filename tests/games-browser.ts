import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { api } from '../server/api'
import { openStorage } from '../server/storage'
import { sampleModel } from './fixture'

const db = await openStorage('', 'memory://')
const app = api(db, sampleModel)
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const addr = server.address()
if (!addr || typeof addr === 'string') throw Error('test server not listening')
const origin = 'http://127.0.0.1:' + addr.port
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true })
page.setDefaultTimeout(8000)
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('Chrome', m.text().slice(0, 250))
})
const root = 'test-results/game/'
mkdirSync(root, { recursive: true })
const button = (name: string) => page.getByRole('button', { name, exact: true })
const frame = page.frameLocator('iframe[title="单人游戏"]')
const play = (name: string) => frame.getByRole('button', { name, exact: true })
async function checkRatio(width: number, height: number, selector = '.gc-viewport') {
  const box = await page.locator(selector).boundingBox()
  assert(
    box && Math.abs(box.width / box.height - width / height) < 0.01,
    '游戏区域比例 ' + width + ':' + height + ' ' + JSON.stringify(box),
  )
  const screen = page.viewportSize()!
  assert(
    box.x >= -1 &&
      box.y >= -1 &&
      box.x + box.width <= screen.width + 1 &&
      box.y + box.height <= screen.height + 1,
  )
}
const shot = async (name: string) => {
  await page.waitForTimeout(430)
  await page.screenshot({ path: root + name + '.png' })
}
const checkPosters = async () => {
  await page.waitForFunction(() => {
    const covers = document.querySelectorAll<HTMLImageElement>('.gc-cover img:not(.blurred)')
    return (
      covers.length === 2 &&
      Array.from(covers).every((img) => {
        const rect = img.getBoundingClientRect()
        const box = img.parentElement!.getBoundingClientRect()
        return (
          img.complete &&
          img.naturalWidth > 0 &&
          img.offsetWidth === img.naturalWidth &&
          rect.width <= box.width + 1 &&
          rect.height <= box.height + 1 &&
          Math.min(Math.abs(rect.width - box.width), Math.abs(rect.height - box.height)) < 1
        )
      })
    )
  })
}
try {
  await page.goto(origin)
  await play('开始游戏').waitFor()
  assert.equal(await page.locator('.gc-search kbd').count(), 0)
  await page.locator('.gc-ambient img').waitFor()
  await checkRatio(3, 4)
  await shot('home')
  await page.setViewportSize({ width: 390, height: 844 })
  await checkRatio(3, 4)
  await shot('mobile')
  const cdp = await page.context().newCDPSession(page)
  const zoom = await button('全屏').elementHandle()
  const zoomBox = (await zoom!.boundingBox())!
  async function checkZoom() {
    assert(
      await zoom!.evaluate((el, box) => {
        const rect = el.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return (
          el.isConnected && Math.abs(rect.x - box.x) < 1 && Math.abs(rect.y - box.y) < 1 && el.contains(hit)
        )
      }, zoomBox),
      '滑动过程中全屏按钮应始终停在原位且可点击',
    )
  }
  async function swipe(up: boolean) {
    await page.waitForTimeout(600)
    const x = 180,
      y = up ? 461 : 208
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: up ? 208 : 461 }],
    })
    await page.locator('.gc-screen[inert]').waitFor({ state: 'attached' })
    await checkZoom()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(90)
    await checkZoom()
    await page.locator('.gc-screen[inert]').waitFor({ state: 'detached' })
    await checkZoom()
  }
  await swipe(true)
  await play('开始潜游').waitFor()
  await checkRatio(9, 16)
  await shot('tide-mobile')
  await swipe(false)
  await play('开始游戏').waitFor()
  // 从按钮上划走不能误触。快速滑动后浏览器可能只派发触摸事件，不再合成 click。
  const point = { x: zoomBox.x + zoomBox.width / 2, y: zoomBox.y + zoomBox.height / 2 }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: point.x, y: point.y + 100 }],
  })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await checkZoom()
  await zoom!.evaluate((el) =>
    el.addEventListener(
      'touchend',
      (e) => {
        if (e.cancelable) e.preventDefault()
      },
      { once: true, passive: false },
    ),
  )
  await button('全屏').tap()
  await button('退出全屏').tap()
  await checkZoom()
  await button('全屏').tap()
  await button('退出全屏').tap()
  await checkZoom()
  console.log('PASS 手机上滑、下滑和切换动画期间全屏按钮保持可见，进入和退出全屏正常')
  await cdp.detach()
  await page.setViewportSize({ width: 1280, height: 720 })
  await shot('laptop')
  const drag = async (x: number, y: number, dy: number, dx = 0) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  await page.mouse.move(696, 433)
  await page.mouse.down()
  await page.mouse.move(696, 251, { steps: 9 })
  await page.locator('iframe[title="相邻游戏"]').waitFor({ state: 'attached' })
  // 等移动中的 iframe 完成一帧合成后再送达终点，避免最后一个事件落到外层页面。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await page.mouse.move(696, 240)
  await shot('drag')
  const offset = await page
    .locator('.gc-track')
    .evaluate((n) => new DOMMatrixReadOnly(getComputedStyle(n).transform).m42)
  assert(Math.abs(offset + 193) < 6, 'game follows vertical drag, got ' + offset)
  await page.mouse.up()
  await play('开始潜游').waitFor()
  await drag(350, 220, 232)
  await play('开始游戏').waitFor()
  await drag(709, 266, -21)
  await page.waitForTimeout(370)
  await play('开始游戏').waitFor()
  assert.equal(await page.locator('.gc-screen').count(), 1)
  assert.equal(await page.locator('.gc-mini-list h3').innerText(), '精选游戏')
  await drag(635, 285, 101, 161)
  await page.waitForTimeout(300)
  await play('开始游戏').waitFor()
  assert.equal(await page.locator('.gc-screen').count(), 1)
  await button('全屏').click()
  await drag(696, 431, -160)
  await page.waitForTimeout(340)
  await play('开始游戏').waitFor()
  await button('退出全屏').click()
  await play('开始游戏').click()
  await page.waitForTimeout(550)
  await shot('play')
  await button('喜欢').click()
  await page.locator('[aria-label="喜欢"][aria-pressed="true"]').waitFor()
  await button('收藏').click()
  await page.locator('[aria-label="收藏"][aria-pressed="true"]').waitFor()
  await page.locator('.gc-by button').click()
  await button('已关注').waitFor()
  await page.reload()
  await button('关注').first().click()
  await play('开始游戏').waitFor()
  assert.equal(await page.locator('[aria-label="喜欢"]').getAttribute('aria-pressed'), 'true')
  await button('游戏').click()
  await button('最新').click()
  await play('开始游戏').waitFor()
  assert.equal(await page.locator('.gc-mini-list button').count(), 1)
  await button('推荐').click()
  await page.locator('.gc-mini-list').getByText('星跃小兔').click()
  await play('开始游戏').waitFor()
  await page.waitForTimeout(600)
  await page.locator('.gc-screen').hover()
  await page.mouse.wheel(0, 420)
  await play('开始潜游').waitFor()
  await shot('tide')
  await play('开始潜游').click()
  await button('下一个游戏').click()
  await frame.getByRole('heading', { name: '糖果翻翻' }).waitFor()
  await checkRatio(4, 3)
  await shot('pairs')
  const cards = frame.locator('section button')
  assert.equal(await cards.count(), 8)
  const known = new Map<string, number>()
  for (let i = 0; i < 8; i++) {
    await cards.nth(i).click()
    const icon = await cards.nth(i).innerText()
    assert.notEqual(icon, '?')
    known.set(icon, known.get(icon) ?? i)
    if (i % 2 === 1) await page.waitForTimeout(720)
  }
  const hidden = async (i: number) => (await cards.nth(i).innerText()) === '?'
  for (let i = 0; i < 8; i++) {
    if (!(await hidden(i))) continue
    await cards.nth(i).click()
    const j = known.get(await cards.nth(i).innerText())!
    if (j !== i) await cards.nth(j).click()
    else {
      const other = (await Promise.all([...Array(8)].map((_, k) => hidden(k)))).findIndex(Boolean)
      await cards.nth(other).click()
      await page.waitForTimeout(720)
    }
  }
  await play('挑战下一关').waitFor()
  await frame.getByText(/第 2 关/).waitFor()
  // 在同一次浏览中回到刚刚过关的游戏，不能沿用第 1 关的首帧。
  await button('上一个游戏').click()
  await play('开始潜游').waitFor()
  await page.locator('.gc-player.ready').waitFor()
  await page.waitForSelector('.gc-capture', { state: 'detached' })
  await page.route(
    '**/api/games/pairs/play',
    async (route) => {
      await new Promise((r) => setTimeout(r, 500))
      await route.continue().catch(() => {})
    },
    { times: 1 },
  )
  await page.mouse.move(690, 535)
  await page.mouse.down()
  await page.mouse.move(690, 85, { steps: 5 })
  const first = await page.locator('.gc-screen[inert] .gc-player img').evaluate((img: HTMLImageElement) => {
    const doc = new DOMParser().parseFromString(decodeURIComponent(img.src.split(',')[1]), 'image/svg+xml')
    return doc.querySelectorAll('section button').length
  })
  assert.equal(first, 10, '通关后旧封面应失效')
  await page.mouse.up()
  await frame.getByText(/第 2 关/).waitFor()
  await cards.nth(9).waitFor()
  assert.equal(await cards.count(), 10)
  await page.reload()
  await frame.getByText(/第 2 关/).waitFor()
  console.log('PASS games, interactions, saves and follow feed')
  await button('我的').click()
  await button('我的收藏').click()
  await page.locator('.gc-replay').filter({ hasText: '星跃小兔' }).waitFor()
  await page.locator('.gc-create').click()
  await page.locator('.composer textarea').waitFor()
  const blank = new URL(page.url()).searchParams.get('project')
  assert(blank)
  await button('返回首页').click()
  await button('我的').click()
  await page.locator('.gc-add').click()
  await page.locator('.composer textarea').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('project'), blank)
  const picker = page.locator('.composer .ratio-trigger')
  const locked = page.locator('.composer .ratio-locked')
  assert.equal(await page.locator('dialog, .top .ratio-trigger').count(), 0)
  assert.equal(await picker.innerText(), '9:16')
  assert.equal(await page.locator('.gc-starters').count(), 0)
  await shot('create')
  await picker.click()
  assert.deepEqual(await page.locator('.ratio-options b').allTextContents(), ['16:9', '9:16', '4:3', '3:4'])
  assert.equal(await button('9:16').getAttribute('aria-pressed'), 'true')
  await shot('ratio-picker')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.ratio-options').count(), 0)
  await page.setViewportSize({ width: 320, height: 660 })
  await picker.click()
  await shot('ratio-mobile')
  const menu = await page.locator('.ratio-popover').boundingBox()
  assert(menu && menu.x >= 0 && menu.x + menu.width <= 320 && menu.y >= 0)
  const tools = page.locator('.composer .compose-tools')
  assert(await tools.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await button('4:3').click()
  await picker.filter({ hasText: '4:3' }).waitFor()
  await page.locator('.model').click()
  await button('混合模型模式').click()
  await shot('model-small')
  const choices = await page.locator('.model-panel').boundingBox()
  assert(choices && choices.x >= 0 && choices.x + choices.width <= 320 && choices.y >= 0)
  assert(await page.locator('.model-panel').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await button('单模型模式').click()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await picker.filter({ hasText: '4:3' }).waitFor()
  let tasks = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/generate')) {
      tasks++
      assert.equal(r.postDataJSON().local, false)
    }
  })
  await page.locator('.composer textarea').fill('开发糖果翻牌游戏')
  await page.locator('.model').click()
  assert.equal(await button('单模型模式').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.model-panel select').count(), 1)
  assert.equal(await page.getByText('本地模板').count(), 0)
  await shot('model-single')
  await button('混合模型模式').click()
  assert.equal(await button('混合模型模式').getAttribute('aria-pressed'), 'true')
  await page.locator('.model-panel small').filter({ hasText: '暂时只提供 DeepSeek 一个模型' }).waitFor()
  for (const name of ['领导模型', '干活模型']) {
    const field = page.getByRole('combobox', { name, exact: true })
    assert.deepEqual(await field.locator('option').allTextContents(), ['DeepSeek Flash'])
    await field.selectOption('deepseek-flash')
  }
  await shot('model-mixed')
  assert.equal(tasks, 0)
  assert.equal(await picker.innerText(), '4:3')
  await picker.click()
  await button('16:9').click()
  await picker.filter({ hasText: '16:9' }).waitFor()
  assert.equal(await page.locator('.composer textarea').inputValue(), '开发糖果翻牌游戏')
  await page.locator('.send').click()
  await page.locator('.status.good').waitFor({ timeout: 18000 })
  assert.equal(tasks, 1)
  assert.equal(await locked.innerText(), '16:9')
  assert.equal(await page.locator('.ratio-trigger').count(), 0)
  await checkRatio(16, 9, '.preview iframe')
  await shot('ratio-editor')
  await button('发布').click()
  await page.locator('dialog input').fill('云上糖果')
  await button('确认发布').click()
  await page.locator('.live-link strong').waitFor()
  const url = await page.locator('.live-link a').getAttribute('href')
  assert.ok(url)
  await shot('published')
  const guest = await browser.newPage()
  await guest.goto(url)
  await guest
    .frameLocator('iframe[title="单人游戏"]')
    .getByText(/第 1 关/)
    .waitFor({ timeout: 8000 })
  assert.equal(await guest.locator('.gc-description b').innerText(), '云上糖果')
  const gameBox = await guest.locator('.gc-viewport').boundingBox()
  assert(gameBox && Math.abs(gameBox.width / gameBox.height - 16 / 9) < 0.01)
  await guest.close()
  await page.locator('dialog').getByText('返回首页').click()
  await button('我的').click()
  await page.locator('.gc-work').waitFor()
  await page.locator('.gc-cover img:not(.blurred)').waitFor({ timeout: 16000 })
  await shot('mine')
  await page.locator('.gc-cover').click()
  await page.locator('.status.good').waitFor()
  await page
    .frameLocator('iframe[title="应用预览"]')
    .getByText(/第 1 关/)
    .waitFor()
  const chat = await page.locator('.chat').boundingBox()
  const preview = await page.locator('.preview').boundingBox()
  assert(chat && preview && chat.x + chat.width <= preview.x)
  assert.equal(await locked.innerText(), '16:9')
  assert.equal(await page.locator('.ratio-trigger').count(), 0)
  await page.reload()
  await page.locator('.status.good').waitFor()
  assert.equal(await locked.innerText(), '16:9')
  await checkRatio(16, 9, '.preview iframe')
  await button('发布').click()
  page.once('dialog', (d) => d.accept())
  await button('下线').click()
  await button('确认发布').waitFor()
  assert.equal(
    (
      await page.request.get(origin + '/api/games/' + new URL(url).searchParams.get('game') + '/play', {
        headers: { 'x-forma': '1' },
      })
    ).status(),
    404,
  )
  await page.locator('dialog').getByTitle('关闭').click()
  await button('返回首页').click()
  await page.locator('.gc-create').click()
  await picker.click()
  await button('3:4').click()
  await picker.filter({ hasText: '3:4' }).waitFor()
  await page.locator('.composer textarea').fill('做一款小兔跳跃游戏')
  await page.locator('.send').click()
  await page.locator('.status.good').waitFor({ timeout: 18000 })
  assert.equal(await locked.innerText(), '3:4')
  await checkRatio(3, 4, '.preview iframe')
  await page.frameLocator('iframe[title="应用预览"]').getByText('开始游戏').waitFor()
  await button('返回首页').click()
  await button('我的').click()
  await page.locator('.gc-cover img:not(.blurred)').nth(1).waitFor({ timeout: 15000 })
  await page.waitForSelector('.gc-capture', { state: 'detached' })
  await checkPosters()
  await shot('covers')
  await page.setViewportSize({ width: 390, height: 844 })
  await checkPosters()
  await shot('covers-mobile')
  await page.locator('.gc-cover').first().click()
  await page.frameLocator('iframe[title="应用预览"]').getByText('开始游戏').waitFor()
  console.log(
    'PASS single and mixed model menus, simulated creation, publishing, independent play, edit and unpublish',
  )
  assert.deepEqual(errors, [])
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-620), errors)
  await shot('failure')
  throw e
} finally {
  await browser.close()
  server.close()
  await db.close()
}
