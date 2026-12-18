import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { ActiveTask, Project } from '../shared/model'

// 拦截所有请求。测试真实构建产物和浏览器历史，无需再启动工作台，也不会调用模型。
const origin = 'http://127.0.0.1:4186'
const projects: Project[] = ['甲', '乙'].map((name, index) => ({
  id: String(index + 1),
  name,
  revision: 0,
  aspectRatio: '16:9',
  updated: new Date().toISOString(),
  files: {},
  versions: [],
  versionHistory: [],
  conversation: [],
}))
const [a, b] = projects
const calls: string[] = []
const errors: string[] = []
let active: ActiveTask | undefined
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (url.origin !== origin) return route.abort()
    if (!path.startsWith('/api/')) {
      return route.fulfill({
        path: join(process.env.TEST_BUILD || 'dist', path === '/' ? 'index.html' : path),
      })
    }
    if (request.method() !== 'GET') calls.push(path)
    if (path === '/api/boot')
      return route.fulfill({
        json: {
          projects,
          runningProjectId: active ? a.id : undefined,
          model: 'fixture',
          player: { id: 'player', nickname: '测试' },
        },
      })
    if (path === '/api/games') return route.fulfill({ json: [] })
    if (path === '/api/projects/1/version/1') return route.fulfill({ json: a.files })
    const project = projects.find((p) => path === '/api/projects/' + p.id + '/view')
    if (project) return route.fulfill({ json: { ...project, active: project === a ? active : undefined } })
    if (path === '/api/projects/1/generate') {
      const { runId, prompt } = request.postDataJSON()
      active = { id: runId, request: prompt, actions: ['开始修改'], progress: '开始修改', replies: [] }
    }
    if (active && (path === '/api/projects/1/generate' || path === '/api/projects/1/events/' + active.id))
      return route.fulfill({ json: active, headers: { 'x-test-stream': '1' } })
    errors.push(path)
    return route.abort()
  })
  // 让进度流在两次导航之间一直打开，模拟已收到首条快照的后台任务。
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = async (url, options) => {
      const response = await original(url, options)
      if (!response.headers.has('x-test-stream')) return response
      const task = await response.json()
      return new Response(
        new ReadableStream({
          start(controller) {
            const snapshot = JSON.stringify({ type: 'snapshot', task })
            controller.enqueue(new TextEncoder().encode('data: ' + snapshot + '\n\n'))
            options?.signal?.addEventListener('abort', () => controller.close(), { once: true })
          },
        }),
      )
    }
  })
  const mine = page.locator('.gc-work-name').filter({ hasText: a.name })
  const input = page.getByLabel('输入需求')
  const menu = page.getByTitle('切换和管理项目')
  const status = page.locator('.running [role="status"]')
  const background = page.locator('.background-task')
  const send = page.locator('.composer .send')
  await page.goto(origin + '/?page=mine')
  await mine.click()
  await input.fill('制作跑酷游戏')
  await page.getByTitle('发送需求').click()
  await status.filter({ hasText: '开始修改' }).waitFor()
  assert(await input.isEnabled(), '正在运行的项目也能预先写下一条消息')
  await input.fill('甲的下一条消息')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '甲的下一条消息')
  assert(await page.getByTitle('停止生成').isEnabled())
  await page.reload()
  await status.filter({ hasText: '开始修改' }).waitFor()
  assert.equal(await input.inputValue(), '甲的下一条消息')
  assert(await menu.isEnabled())
  assert(await page.getByTitle('返回首页').isEnabled())
  await page.goBack()
  await mine.filter({ hasText: 'AI 执行中' }).waitFor()
  assert(!new URL(page.url()).searchParams.has('project'))
  await page.goForward()
  await status.filter({ hasText: '开始修改' }).waitFor()
  await menu.click()
  await page.locator('.project-open').filter({ hasText: b.name }).click()
  await menu.filter({ hasText: b.name }).waitFor()
  assert.equal(await page.locator('.running').count(), 0)
  await input.fill('乙的草稿')
  assert(await send.isDisabled())
  assert.match(await background.innerText(), /正在后台生成\s*1\/1/)
  assert.equal(await send.evaluate((el) => getComputedStyle(el).cursor), 'not-allowed')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '乙的草稿')
  assert(active)
  active.progress = '开始预检'
  active.actions.push(active.progress)
  await page.goBack()
  await status.filter({ hasText: active.progress }).waitFor()
  assert.equal(await input.inputValue(), '甲的下一条消息')
  assert.equal(await page.locator('.running .user-msg').innerText(), active.request)
  await page.locator('.running summary').click()
  await page.locator('.running ol li').first().waitFor()
  assert.deepEqual(await page.locator('.running ol li').allTextContents(), active.actions)
  await page.goForward()
  await menu.filter({ hasText: b.name }).waitFor()
  assert.equal(await input.inputValue(), '乙的草稿')
  await background.click()
  await status.filter({ hasText: active.progress }).waitFor()
  await page.getByTitle('返回首页').click()
  await mine.filter({ hasText: 'AI 执行中' }).waitFor()
  await page.locator('.gc-work-name').filter({ hasText: b.name }).click()
  await background.waitFor()
  // 模拟任务在另一个项目打开时保存，由工作台同步最新版本并解除发送限制。
  a.revision = 1
  a.files = { 'App.tsx': 'export default function App() { return <b>跑酷完成</b> }' }
  a.versions = [
    {
      revision: 1,
      parentRevision: 0,
      created: a.updated,
      mode: 'model',
      request: active.request,
      actions: active.actions,
      summary: '已添加跳跃',
    },
  ]
  a.versionHistory = a.versions
  a.conversation = [{ kind: 'version', revision: 1 }]
  active = undefined
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await background.waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), '乙的草稿')
  assert(await send.isEnabled())
  // 此标签页已打开乙，切换到其他标签页发起任务后再回来。
  active = { id: 'other-tab', request: '调整角色', progress: '修改中', actions: [], replies: [] }
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await background.getByText('1/1', { exact: true }).waitFor()
  assert(await send.isDisabled())
  active = undefined
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await background.waitFor({ state: 'detached' })
  assert(await send.isEnabled())
  assert.equal(await input.inputValue(), '乙的草稿')
  await menu.click()
  await page.locator('.project-open').filter({ hasText: a.name }).click()
  await page.frameLocator('iframe[title="应用预览"]').getByText('跑酷完成').waitFor()
  assert.equal(await page.locator('.thread .user-msg').innerText(), '制作跑酷游戏')
  assert.equal(await input.inputValue(), '甲的下一条消息')
  assert(await send.isEnabled())
  assert.deepEqual(calls, ['/api/projects/1/generate'])
  assert.deepEqual(errors, [])
  console.log('OK · 切换项目和前进后退可重接任务，草稿独立，只发起一次生成且未发送停止请求')
} finally {
  await browser.close()
}
