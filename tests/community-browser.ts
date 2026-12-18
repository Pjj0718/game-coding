import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { chromium, type FrameLocator, type Page } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { api } from '../server/api'
import { openStorage } from '../server/storage'

const db = await openStorage('', 'memory://')
const app = api(db)
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const address = server.address()
if (!address || typeof address === 'string') throw Error('测试服务不可用')
const root = 'http://127.0.0.1:' + address.port
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const output = 'test-results/community'
mkdirSync(output, { recursive: true })
const errors: string[] = []
const headers = { 'x-forma': '1' }
async function play(nickname: string, width: number, height: number) {
  const page = await browser.newPage({ viewport: { width, height } })
  page.setDefaultTimeout(11000)
  page.on('pageerror', (err) => errors.push(err.message))
  await page.request.get(root + '/api/boot', { headers })
  assert.ok((await page.request.post(root + '/api/profile', { headers, data: { nickname } })).ok())
  await page.goto(root + '/?game=pairs')
  const frame = page.frameLocator('iframe[title="单人游戏"]')
  await frame.getByText(/第 1 关/).waitFor()
  return { page, frame }
}
async function ranks(frame: FrameLocator) {
  await frame.getByRole('button', { name: '排行榜', exact: true }).click()
  const dialog = frame.getByRole('dialog')
  await dialog.locator('.totals').waitFor()
  await dialog.locator('button[aria-label="刷新排行榜"]:enabled').waitFor()
  return dialog
}
async function win(page: Page, frame: FrameLocator) {
  const cards = frame.locator('section button')
  const known = new Map<string, number>()
  const found = new Set<number>()
  let steps = 0
  // 只读取翻开后可见的牌面，按记忆配对。这里不调用报分接口。
  while (found.size < 8) {
    const unseen = (except?: number) =>
      Array.from({ length: 8 }, (_, i) => i).find(
        (i) => i !== except && !found.has(i) && ![...known.values()].includes(i),
      )!
    const first = unseen()
    await cards.nth(first).click()
    const x = await cards.nth(first).innerText()
    assert.notEqual(x, '?')
    const second = known.get(x) ?? unseen(first)
    await cards.nth(second).click()
    steps++
    const y = await cards.nth(second).innerText()
    assert.notEqual(y, '?')
    if (x === y) {
      found.add(first)
      found.add(second)
      known.delete(x)
    } else {
      await page.waitForTimeout(705)
      const previous = known.get(y)
      known.set(x, first)
      if (previous !== undefined) {
        await cards.nth(previous).click()
        await cards.nth(second).click()
        steps++
        found.add(previous)
        found.add(second)
        known.delete(y)
      } else known.set(y, second)
    }
  }
  await frame.locator('button.next:enabled').waitFor()
  await frame.getByText(/第 2 关/).waitFor()
  return steps
}
try {
  const a = await play('白桃', 1366, 800)
  const b = await play('青柠', 390, 844)
  const first = await ranks(a.frame)
  await first.getByText(/还没有成绩/).waitFor()
  await first.getByRole('button', { name: '关闭排行榜' }).click()
  const one = await win(a.page, a.frame)
  const shared = await ranks(b.frame)
  assert.match(await shared.innerText(), /白桃/)
  assert.deepEqual(await shared.locator('.totals b').allTextContents(), ['1', '1', String(one)])
  await shared.getByRole('button', { name: '关闭排行榜' }).click()
  const two = await win(b.page, b.frame)
  const mobile = await ranks(b.frame)
  assert.deepEqual(await mobile.locator('.totals b').allTextContents(), ['2', '2', String(one + two)])
  assert.equal(await mobile.locator('.standing').count(), 2)
  assert.match(await mobile.locator('.mine').innerText(), /青柠/)
  await b.page.screenshot({ path: output + '/mobile.png' })
  await a.page.reload()
  await a.frame.getByText(/第 2 关/).waitFor()
  const desktop = await ranks(a.frame)
  assert.match(await desktop.locator('.mine').innerText(), /白桃/)
  assert.deepEqual(await desktop.locator('.standing b').allTextContents(), ['1', '1'])
  await a.page.screenshot({ path: output + '/desktop.png' })
  console.log('OK · 两个独立玩家实际通关，同分并列，个人进度独立、公共统计准确，刷新后仍可见')
  const res = await a.page.request.post(root + '/api/projects', {
    headers,
    data: { template: 'pairs', aspectRatio: '4:3' },
  })
  const project = await res.json()
  let writes = 0
  a.page.on('request', (r) => {
    if (r.url().endsWith('/community')) writes++
  })
  await a.page.goto(root + '/?project=' + project.id)
  const editor = a.page.frameLocator('iframe[title="应用预览"]')
  await editor.getByText(/第 1 关/).waitFor()
  const preview = await ranks(editor)
  assert.deepEqual(await preview.locator('.totals b').allTextContents(), ['0', '0', '0'])
  await preview.getByRole('button', { name: '关闭排行榜' }).click()
  await win(a.page, editor)
  const practice = await ranks(editor)
  assert.match(await practice.innerText(), /仅限本次试玩/)
  assert.equal(await practice.locator('.standing').count(), 1)
  assert.equal(writes, 0)
  await mobile.getByRole('button', { name: '刷新排行榜' }).click()
  await mobile.locator('button[aria-label="刷新排行榜"]:enabled').waitFor()
  assert.deepEqual(await mobile.locator('.totals b').allTextContents(), ['2', '2', String(one + two)])
  assert.deepEqual(errors, [])
  console.log('OK · 编辑器通关仅改变试玩榜，全程没有触发正式榜单请求')
  const download = a.page.waitForEvent('download')
  await a.page.locator('[title="下载源码"]').click()
  await (await download).saveAs(output + '/export.zip')
  const zip = unzipSync(readFileSync(output + '/export.zip'))
  assert(zip['src/platform.json'] && zip['community.ts'] && zip['practice.ts'] && zip['sdk.ts'])
  console.log('OK · 已导出包含榜单与统计的测试游戏')
} finally {
  await browser.close()
  server.close()
  await db.close()
}
