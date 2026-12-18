import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { api } from '../server/api'
import { openStorage } from '../server/storage'
import { reply, finish, write, type ScriptCall, isDecision, startExecution, textReply } from './fixture'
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
const initialRequest = '创建一个横版跑酷游戏'
const followup = '先实现跳跃和收集星星，保留之前的草稿。'
let releaseFollowup!: () => void
const holdFollowup = new Promise<void>((resolve) => {
  releaseFollowup = resolve
})
let resumeAfterWrite!: () => void
const afterWrite = new Promise<void>((resolve) => {
  resumeAfterWrite = resolve
})
let recoveryRounds = 0
let renewed = false
const discussion = '仙剑奇侠传1是什么类型的游戏？只聊形式。'
const recommendation = '建议用俯视角地图和回合制战斗。'
const review = '分析当前游戏的界面，先别动代码'
const continuation = 'OK，就按刚才的方案做'
let releaseDiscussion!: () => void
const thinking = new Promise<void>((resolve) => {
  releaseDiscussion = resolve
})
const transport: typeof fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body))
  const ctx = JSON.parse(body.messages[1].content)
  const names = body.tools.map((t: { function: { name: string } }) => t.function.name)
  if (ctx.request === discussion) {
    await thinking
    return textReply('可以从视角和玩法来区分。', recommendation)
  }
  if (ctx.request === review) {
    if (isDecision(init)) return reply(['analyze_project', {}])
    assert.match(ctx.project.files['App.tsx'], /青山继续/)
    assert.equal(ctx.project.files['game/logic.ts'], 'export const range = 42')
    if (!ctx.observations.length) return reply(['read_file', { path: 'App.tsx' }])
    return textReply('目前仅有标题，建议补充交互。')
  }
  if (isDecision(init)) return reply(startExecution)
  if (ctx.request === continuation) {
    assert(ctx.history.at(-1).result.includes(recommendation))
    return reply(write, finish)
  }
  if (ctx.request === initialRequest) {
    ++recoveryRounds
    if (recoveryRounds <= 6) return reply(['list_files', {}])
    assert.deepEqual(
      ctx.clarifications.map((c: { answer: string }) => c.answer),
      [followup],
    )
    if (recoveryRounds <= 13) {
      assert.deepEqual(names.sort(), ['ask_user', 'write_file'])
      assert.match(ctx.strategy, /App.tsx/)
      if (recoveryRounds === 7) await holdFollowup
      // 模拟补充已收到，但模型连续返回缺少文件内容的指令，导致第二次暂停。
      if (recoveryRounds <= 12) return reply(['write_file', { path: appPath }])
      return reply(write)
    }
    assert(names.includes('finish'))
    assert.equal(ctx.strategy, '')
    renewed = true
    return reply(finish)
  }
  if (ctx.request === '停止测试') {
    if (ctx.project.files['App.tsx'] && !ctx.project.files['game/logic.ts'])
      return reply(['write_file', { path: 'game/logic.ts', content: 'export const range = 42' }])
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
    if (stalled === 7) {
      assert.match(ctx.strategy, /目录/)
      assert(!names.includes('list_files'))
      assert(names.includes('edit_file'))
      assert.deepEqual(ctx.clarifications, [])
      return reply(edit('青山', '青山继续'))
    }
    assert(names.includes('list_files'))
    return reply(finish)
  }
  if (ctx.request === '放弃测试') return reply(['ask_user', { question: '确定主题？' }])
  if (index === 2) await afterWrite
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
  const field = page.locator('.composer textarea')
  await field.fill('停止后我也不想丢失这句')
  await field.press('Enter')
  assert.equal((await project()).active?.request, '停止测试')
  await page.getByTitle('停止生成').click()
  while (!cancelled && Date.now() < firstDeadline) await page.waitForTimeout(50)
  assert(cancelled)
  waiting = cancelled = false
  await page.locator('.stopped').first().waitFor()
  assert.equal(await field.inputValue(), '停止后我也不想丢失这句')
  await field.fill('')
  await picker.click()
  await page.getByRole('button', { name: '16:9' }).click()
  await picker.filter({ hasText: '16:9' }).waitFor()
  await send('生成一个带标题的游戏')
  try {
    const running = page.locator('.running')
    await running.getByText('创建 App.tsx', { exact: true }).waitFor()
    assert.deepEqual(await running.locator('li').allTextContents(), ['创建 App.tsx'])
    const taskId = (await project()).active?.id
    assert(taskId)
    await page.reload()
    await running.getByText('创建 App.tsx', { exact: true }).waitFor()
    assert.equal((await project()).active?.id, taskId)
    assert.equal(await running.locator('.user-msg').innerText(), '生成一个带标题的游戏')
    await running.locator('summary').click()
    await running.locator('.pause-steps ol').waitFor()
    assert.match(await running.locator('.pause-steps ol').innerText(), /更新计划/)
  } finally {
    resumeAfterWrite()
  }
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
  assert.equal(saves, 0, '服务端负责保存，浏览器不重复提交')
  assert.equal(index, 11)
  assert.equal(checks, 0, '有任务编号时由后台完成所有预检')
  assert.equal((await project()).revision, 1)
  assert.deepEqual((await project()).versions[0].replies, [
    { question: '页面标题用什么？', answer: '青山' },
  ])
  assert.equal(await page.locator('.composer .ratio-locked').innerText(), '16:9')
  assert.equal(await picker.count(), 0)
  console.log('OK · 11 轮模拟推理，真实浏览器 3 次编译失败、1 次启动失败，暂停追问、刷新、续跑后只保存 v1')
  await send('重复测试')
  await text('继续任务').waitFor()
  assert.equal(stalled, 6)
  assert.equal((await project()).revision, 1)
  // 成功续写后只应挂载一次新版预览，异步编译时不能先拿旧代码初始化新窗口。
  const previewStarts = await page.evaluateHandle(() => {
    let count = 0
    const observer = new MutationObserver((changes) => {
      for (const { target } of changes)
        if (target instanceof HTMLIFrameElement && target.title === '应用预览') count++
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['srcdoc'] })
    return () => {
      observer.disconnect()
      return count
    }
  })
  await text('继续任务').click()
  await frame.getByText('青山继续').waitFor()
  assert.equal(await previewStarts.evaluate((stop) => stop()), 1, '新版预览被重复挂载')
  await previewStarts.dispose()
  assert.equal(saves, 0)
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
  await page.locator('.stopped').last().getByText('已停止', { exact: true }).waitFor()
  assert.equal(await page.locator('.stopped .user-msg').last().textContent(), '停止测试')
  await page.locator('.draft-status').filter({ hasText: '1 个文件变更' }).waitFor()
  assert.equal(await page.getByText('放弃修改', { exact: true }).count(), 0)
  await frame.getByText('青山继续').waitFor()
  assert.equal((await project()).revision, 2)
  await page.reload()
  await page.locator('.draft-status').click()
  await page.getByRole('button', { name: 'game/logic.ts', exact: true }).waitFor()
  assert.equal(await page.getByLabel('选择源码文件').inputValue(), 'game/logic.ts')
  await page.getByRole('button', { name: '预览', exact: true }).click()
  await page.locator('.stopped').last().getByText('填回输入框').click()
  assert.equal(await page.locator('.composer textarea').inputValue(), '停止测试')
  assert.equal((await project()).active, undefined)
  assert(!/本次约|本段约|费用不限|预计消费/.test(await page.locator('.chat').innerText()))
  assert.deepEqual(errors, [])
  console.log('OK · 取消请求传播到模型，预览和 v2 均保留')
  await page.locator('.history-link').filter({ hasText: '预览 v1' }).click()
  await page.locator('.history-preview').waitFor()
  await send(review)
  await page.locator('.answer').getByText('只读分析', { exact: true }).waitFor()
  await page.locator('.answer').getByText('目前仅有标题，建议补充交互。').waitFor()
  assert.match(await page.locator('.history-preview').innerText(), /v1/)
  assert.equal((await project()).revision, 2)
  await page.reload()
  await page.locator('.answer').getByText('只读分析', { exact: true }).waitFor()
  assert.equal(await page.locator('.paused-task').count(), 0)
  assert.equal((await project()).agentDraft?.files['game/logic.ts'], 'export const range = 42')
  console.log('OK · 预览 v1 时只读分析 v2 上的工作草稿，回答后仍预览 v1，重开不多出版本')
  await page.context().clearCookies()
  await page.goto(base)
  await page.locator('.gc-create').click()
  await send(discussion)
  try {
    await page.locator('.running').waitFor()
    await field.fill(continuation)
    await field.press('Enter')
    await page.reload()
    await page.locator('.running').waitFor()
    assert.equal(await field.inputValue(), continuation)
  } finally {
    releaseDiscussion()
  }
  await page.locator('.answer').getByText('对话', { exact: true }).waitFor()
  assert.equal(await page.locator('.artifact').count(), 0)
  await page.reload()
  await page.locator('.answer').getByText(recommendation, { exact: false }).waitFor()
  assert.equal(await field.inputValue(), continuation)
  await field.press('Enter')
  await frame.getByText('测试', { exact: true }).waitFor()
  assert.equal(await page.locator('.artifact').count(), 1)
  assert.deepEqual(await page.locator('.thread .user-msg').allTextContents(), [discussion, continuation])
  console.log('OK · 先讨论，刷新再确认执行，首次只保存 v1')
  await page.context().clearCookies()
  await page.goto(base)
  await page.locator('.gc-create').click()
  await send(initialRequest)
  await text('继续任务').waitFor()
  assert.match(await page.locator('.paused-task > p').innerText(), /反复查看.*目录/)
  await page.locator('.pause-steps summary').click()
  assert.match(await page.locator('.pause-steps ol').innerText(), /查看项目目录/)
  const followupBubble = page.locator('.user-msg').filter({ hasText: followup })
  const posted = page.waitForRequest((r) => r.url().endsWith('/generate'))
  await send(followup)
  assert.equal((await posted).postDataJSON().prompt, followup)
  try {
    await page.locator('.running .user-msg').filter({ hasText: followup }).waitFor()
  } finally {
    releaseFollowup()
  }
  await text('继续任务').waitFor()
  assert.equal(recoveryRounds, 12)
  assert.equal(await followupBubble.count(), 1)
  assert.match(await page.locator('.paused-task > p').innerText(), /无法执行的工具指令/)
  await page.reload()
  await text('继续任务').waitFor()
  assert.deepEqual(await page.locator('.thread .user-msg').allTextContents(), [initialRequest, followup])
  await text('继续任务').click()
  await frame.getByText('测试', { exact: true }).waitFor()
  assert(renewed)
  await page.reload()
  await frame.getByText('测试', { exact: true }).waitFor()
  assert.deepEqual(await page.locator('.thread .user-msg').allTextContents(), [initialRequest, followup])
  assert.deepEqual(errors, [])
  console.log('OK · 上箭头补充、二次暂停、刷新、空白继续及保存后重开都保留原始需求和补充消息')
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
