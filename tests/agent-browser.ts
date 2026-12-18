import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { api } from '../server/api'
import { openStorage } from '../server/storage'
import { reply, finish, write, type ScriptCall } from './fixture'
import type { Project } from '../shared/model'

const db = await openStorage('', 'memory://')
const appPath = 'App.tsx'
const edit = (before: string, after: string): ScriptCall => ['edit_file', { path: appPath, before, after }]
const script: ScriptCall[][] = [
  [['update_plan', { steps: ['准备页面', '编译和试运行'] }]],
  [['write_file', { path: appPath, content: 'const = 1' }]],
  [['run_build', {}]],
  [['write_file', { path: appPath, content: 'export default => 2' }], finish],
  [['write_file', { path: appPath, content: 'export default function App(){return <b>' }], finish],
  [
    ['write_file', { path: appPath, content: 'export default function App(){throw Error("试运行失败")}' }],
    ['run_preview', {}],
  ],
  [write, ['ask_user', { question: '页面标题用什么？' }]],
  [['read_file', { path: appPath }]],
  [edit('测试', '青山'), ['run_build', {}]],
  [['run_preview', {}]],
  [finish],
]
let index = 0,
  stalled = 0,
  waiting = false,
  cancelled = false
const diagnostics: string[] = []
const transport: typeof fetch = async (_url, init) => {
  const ctx = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
  if (ctx.request === '停止测试') {
    waiting = true
    return new Promise((_resolve, reject) =>
      init?.signal?.addEventListener(
        'abort',
        () => {
          cancelled = true
          reject(init?.signal?.reason)
        },
        { once: true },
      ),
    )
  }
  if (ctx.request === '重复测试') {
    stalled++
    if (stalled <= 6) return reply(['list_files', {}])
    return reply(edit('青山', '青山继续'), finish)
  }
  if (ctx.request === '放弃测试') return reply(['ask_user', { question: '确定主题？' }])
  if (ctx.diagnostic) diagnostics.push(ctx.diagnostic)
  if (index === 7) assert.equal(ctx.clarifications.at(-1).answer, '青山')
  if (index === 8) assert.match(ctx.observations.at(-1).result.content, /测试/)
  if (index === 10) assert.equal(ctx.check, 'previewed')
  return reply(...script[index++])
}
const app = api(db, transport)
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const addr = server.address()
if (!addr || typeof addr === 'string') throw Error()
const base = 'http://127.0.0.1:' + addr.port
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage()
page.setDefaultTimeout(16000)
const errors: string[] = []
let saves = 0,
  checks = 0
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (r) => {
  if (r.url().endsWith('/save')) saves++
  if (r.url().endsWith('/check')) checks++
})
const text = (name: string) => page.getByText(name, { exact: true })
const frame = page.frameLocator('iframe[title="应用预览"]')
const send = async (prompt: string) => {
  await page.locator('.composer textarea').fill(prompt)
  await page.locator('.composer .send').click()
}
try {
  await page.goto(base)
  await page.locator('.gc-create').click()
  const picker = page.locator('.composer .ratio-trigger')
  await picker.waitFor()
  const id = new URL(page.url()).searchParams.get('project')
  const project = async () =>
    (await (
      await page.request.get(base + '/api/projects/' + id + '/view', { headers: { 'x-forma': '1' } })
    ).json()) as Project
  await send('停止测试')
  const firstDeadline = Date.now() + 5000
  while (!waiting && Date.now() < firstDeadline) await page.waitForTimeout(50)
  assert(waiting)
  assert(await picker.isDisabled())
  const attempted = await page.request.post(base + '/api/projects/' + id + '/ratio', {
    headers: { 'x-forma': '1' },
    data: { revision: 0, previous: '9:16', aspectRatio: '4:3' },
  })
  assert.equal(attempted.status(), 409)
  assert.match(await attempted.text(), /正在生成/)
  await page.getByTitle('停止生成').click()
  while (!cancelled && Date.now() < firstDeadline) await page.waitForTimeout(50)
  assert(cancelled)
  waiting = cancelled = false
  await picker.click()
  await page.getByRole('button', { name: '16:9' }).click()
  await picker.filter({ hasText: '16:9' }).waitFor()
  await send('生成一个带标题的游戏')
  await text('页面标题用什么？').waitFor()
  assert(await picker.isEnabled())
  assert.equal((await project()).aspectRatio, '16:9')
  assert.equal((await project()).revision, 0)
  assert.equal(saves, 0)
  assert.equal(diagnostics.length, 4)
  assert.match(diagnostics.at(-1)!, /试运行失败/)
  await page.reload()
  await text('页面标题用什么？').waitFor()
  await send('青山')
  await frame.getByText('青山', { exact: true }).waitFor()
  assert.equal(saves, 1)
  assert.equal(index, 11)
  assert.equal(checks, 6)
  assert.equal((await project()).revision, 1)
  assert.equal(await page.locator('.composer .ratio-locked').innerText(), '16:9')
  assert.equal(await picker.count(), 0)
  console.log('OK · 11 轮模拟推理，真实浏览器 3 次编译失败、1 次启动失败，暂停追问、刷新、续跑后只保存 v1')
  await send('重复测试')
  await text('继续任务').waitFor()
  assert.equal(stalled, 6)
  assert.equal((await project()).revision, 1)
  await text('继续任务').click()
  await frame.getByText('青山继续').waitFor()
  assert.equal(saves, 2)
  assert.equal((await project()).revision, 2)
  await send('放弃测试')
  await text('放弃任务').click()
  await page.locator('.paused-task').waitFor({ state: 'detached' })
  assert.equal((await project()).paused, undefined)
  console.log('OK · 重复调用暂停、保留和继续修改 v2、主动放弃')
  await send('停止测试')
  const until = Date.now() + 5000
  while (!waiting && Date.now() < until) await page.waitForTimeout(50)
  assert(waiting)
  await page.getByTitle('停止生成').click()
  while (!cancelled && Date.now() < until) await page.waitForTimeout(50)
  assert(cancelled, '浏览器停止应中止正在执行的模型请求')
  await frame.getByText('青山继续').waitFor()
  assert.equal((await project()).revision, 2)
  assert.deepEqual(errors, [])
  console.log('OK · 取消请求传播到模型，预览和 v2 均保留')
} catch (e) {
  console.error(
    { index, checks, saves, errors, diagnostics, stalled, waiting, cancelled },
    (await page.locator('body').innerText()).slice(-550),
  )
  throw e
} finally {
  await browser.close()
  server.close()
  await db.close()
}
