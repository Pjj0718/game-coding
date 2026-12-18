import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectCheck } from '../server/agent-check'
import { openStorage } from '../server/storage'
import { api } from '../server/api'
import { reply, finish, isDecision, startExecution } from './fixture'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Project } from '../shared/model'

test('预检按画面比例启动、读取当前项目存档、拒绝写入并支持取消', { timeout: 45000 }, async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const p = await db.create('one', 'blank', '16:9')
  const other = await db.create('two', 'blank')
  await db.mutate(p, { collection: 'progress', op: 'add', body: { level: 7 } })
  await db.mutate(other, { collection: 'progress', op: 'add', body: { level: 1 } })
  const check = projectCheck(db, p)
  const ctrl = new AbortController()
  const preview = (content: string) => check('preview', { 'App.tsx': content }, ctrl.signal)
  assert.match((await check('build', { 'App.tsx': 'const = 1' }, ctrl.signal))!, /App.tsx/)
  const manifest = JSON.stringify({
    boards: { record: { order: 'desc' } },
    stats: { wins: { type: 'count' } },
  })
  const publicPreview = (code: string) =>
    check('preview', { 'App.tsx': code, 'platform.json': manifest }, ctrl.signal)
  assert.match(
    (await preview(`
    import {useStats} from '@platform/sdk'
    export default function App(){useStats();return <main>统计</main>}`))!,
    /platform.json/,
  )
  assert.match(
    (await check(
      'build',
      { 'App.tsx': 'export default function App(){}', 'platform.json': '{' },
      ctrl.signal,
    ))!,
    /platform.json/,
  )
  assert.equal(
    await publicPreview(`
    import {useLeaderboard,useStats} from '@platform/sdk'
    export default function App(){
      const b=useLeaderboard('record'), stats=useStats()
      if(b.loading||stats.loading)return null
      if(!b.preview || b.rankings.length || b.myRank !== null || stats.totals.wins !== 0) throw Error('预检混入真实成绩')
      return <main>空榜</main>
    }`),
    undefined,
  )
  assert.match(
    (await publicPreview(`
    import {startRound} from '@platform/sdk'
    startRound()
    export default function App(){return <main>开局</main>}`))!,
    /启动时/,
  )
  assert.equal(
    await preview(`
    import {useRecords} from '@platform/sdk'
    export default function App() {
      if (innerWidth !== 768 || innerHeight !== 432) throw Error('画面比例错误')
      if (window === parent || navigator.onLine) throw Error('未在离线沙箱中')
      const { loading, rows } = useRecords('progress')
      if (loading) return null
      if (rows.length !== 1 || rows[0].level !== 7) throw Error('存档读取错误')
      return <h1>第七关</h1>
    }`),
    undefined,
  )
  const error = await preview(`
    window.__records({op: 'add', collection: 'progress', body: { level: 99 }})
    export default function App(){return <div>游戏</div>}`)
  assert.match(error!, /不能在启动时写入/)
  assert.equal((await db.records(p)).length, 1)
  const waiting = preview('export default function App(){ return null }')
  setTimeout(() => ctrl.abort(), 500)
  await assert.rejects(waiting, { name: 'AbortError' })
})

test('关页后无人接管，后台依次修复编译和启动错误，再独立保存新版本', { timeout: 45000 }, async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const attempts = [
    'const = 1',
    'export default function App() { throw Error("启动检查拦截") }',
    'export default function App() { return <button>开始</button> }',
  ]
  const diagnostics: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const app = api(db, async (_url, init) => {
    await gate
    if (isDecision(init)) return reply(startExecution)
    const body = JSON.parse(String(init?.body))
    const ctx = JSON.parse(body.messages[1].content)
    // 连续运行的空项目首轮只有创建文件和规划等工具，下一轮才能提交检查。
    if (ctx.check === 'unchecked' && Object.keys(ctx.changes).length) return reply(finish)
    const content = attempts[diagnostics.length]
    assert(content)
    diagnostics.push(ctx.diagnostic)
    if (!body.tools.some((tool: { function: { name: string } }) => tool.function.name === 'finish'))
      return reply(['write_file', { path: 'App.tsx', content }])
    return reply(['write_file', { path: 'App.tsx', content }], finish)
  })
  const initial = { host: '127.0.0.1', 'x-forma': '1' }
  const boot = await app.request('/api/boot', { headers: initial })
  const headers = { ...initial, cookie: boot.headers.get('set-cookie')!.split(';')[0] }
  const post = (route: string, payload: unknown) =>
    app.request('/api/projects' + route, {
      headers,
      method: 'POST',
      body: JSON.stringify(payload),
    })
  const p = (await (await post('', { template: 'blank' })).json()) as Project
  const route = '/' + p.id
  const request = '创建游戏'
  const stream = await post(route + '/generate', { revision: 0, prompt: request, runId: randomUUID() })
  const reader = stream.body!.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /snapshot/)
  await reader.cancel()
  release()
  const view = async () =>
    (await (await app.request('/api/projects' + route + '/view', { headers })).json()) as Project
  let project = await view()
  for (let i = 0; i < 300 && project.active; i++) {
    await delay(100)
    project = await view()
  }
  assert(!project.active)
  assert(!project.paused, project.paused?.message)
  assert.equal(project.revision, 1)
  assert.equal(project.versions[0].request, request)
  assert.equal(project.files['App.tsx'], attempts[2])
  assert.equal(project.versions[0].actions.filter((a) => a.includes('检查未通过')).length, 2)
  assert.equal(diagnostics.length, 3)
  assert.match(diagnostics[1], /App.tsx/)
  assert.match(diagnostics[2], /启动检查拦截/)
})
