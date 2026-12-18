import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStorage } from '../server/storage'
import { api } from '../server/api'
import { mkdirSync, mkdtempSync } from 'node:fs'
import type { Boot, AgentCheck, Project } from '../shared/model'
import { AgentSessions } from '../server/agent-sessions'
import { AgentTask } from '../server/agent-context'
import { Pause } from '../server/agent-tools'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { reply, write, finish, textReply, isDecision, startExecution } from './fixture'
import type { EventData } from '../shared/model'
import { AgentRun } from '../server/agent-run'

test('重复或并发新建复用空白项目，保留比例，跳过其他工作区、草稿和已有内容', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const app = api(db)
  const initial = { host: '127.0.0.1', 'x-forma': '1' }
  const login = async () => ({
    ...initial,
    cookie: (await app.request('/api/boot', { headers: initial })).headers.get('set-cookie')!.split(';')[0],
  })
  const headers = await login()
  const post = (path: string, body: unknown, user = headers) =>
    app.request('/api/projects' + path, { method: 'POST', headers: user, body: JSON.stringify(body) })
  const open = async (input: object = {}, user = headers) => {
    const r = await post('', { template: 'blank', ...input }, user)
    assert.equal(r.status, 200)
    return (await r.json()) as Project
  }
  const list = async () => ((await (await app.request('/api/boot', { headers })).json()) as Boot).projects
  const first = await Promise.all(Array.from({ length: 5 }, () => open()))
  assert.equal(new Set(first.map((p) => p.id)).size, 1)
  assert.equal((await list()).length, 1)
  const id = first[0].id
  assert.notEqual((await open({}, await login())).id, id)
  const ratio = await open({ aspectRatio: '16:9' })
  assert.equal(ratio.id, id)
  assert.equal((await open()).aspectRatio, '16:9')
  const other = await open({ draftIds: [id] })
  assert.notEqual(other.id, id)
  assert.equal((await open()).id, other.id)
  assert.equal((await post('/' + other.id + '/rename', { name: '已取名的计划' })).status, 200)
  assert.equal((await open()).id, id)
  assert.equal(
    (await post('/' + id + '/data', { op: 'add', collection: 'scores', body: { value: 77 } })).status,
    200,
  )
  const unused = await open()
  assert.notEqual(unused.id, id)
  assert.notEqual(unused.id, other.id)
  assert.equal((await list()).length, 3)
  await db.recordStop(unused, {
    id: randomUUID(),
    revision: 0,
    request: '保留对话',
    replies: [],
    actions: [],
  })
  const fresh = await open()
  assert.notEqual(fresh.id, unused.id)
  assert.equal(
    (
      await post('/' + fresh.id + '/save', {
        revision: 0,
        mode: 'manual',
        request: '',
        summary: '',
        files: { 'App.tsx': 'export default () => null' },
      })
    ).status,
    200,
  )
  assert.notEqual((await open()).id, fresh.id)
  const limit = 40
  for (let i = (await list()).length; i < limit; i++) {
    assert((await post('', { template: 'tasks' })).ok)
  }
  assert.equal((await list()).length, limit)
  assert.equal((await open()).revision, 0, '达到项目上限也可复用空白项目')
  assert.equal((await list()).length, limit)
})

test('deleting the last project keeps the workspace empty across boots', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const app = api(db)
  const headers = { host: '127.0.0.1', 'x-forma': '1' }
  const initial = await app.request('/api/boot', { headers })
  const cookie = initial.headers.get('set-cookie')!.split(';')[0]
  const guest = { ...headers, cookie }
  const { projects } = (await initial.json()) as Boot
  assert.equal(projects.length, 0)
  const created = await app.request('/api/projects', {
    method: 'POST',
    headers: guest,
    body: JSON.stringify({ template: 'blank' }),
  })
  const project = (await created.json()) as Project
  assert.equal(project.aspectRatio, '9:16')
  const url = '/api/projects/' + project.id
  const deleted = await app.request(url + '/delete', { method: 'POST', headers: guest })
  assert.equal(deleted.status, 200)
  for (let index = 0; index < 2; index++) {
    const result = await app.request('/api/boot', { headers: guest })
    assert.deepEqual(
      ((await result.json()) as Boot).projects.map((item) => item.name),
      [],
    )
  }
  assert.equal((await app.request(url + '/view', { headers: guest })).status, 404)
})

test('首版前可改比例，过期的生成和手写保存请求被拒绝，第一次成功保存后锁定', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const app = api(db)
  const base = { host: '127.0.0.1', 'x-forma': '1' }
  const boot = await app.request('/api/boot', { headers: base })
  const headers = { ...base, cookie: boot.headers.get('set-cookie')!.split(';')[0] }
  const post = (path: string, body: object) =>
    app.request('/api/projects' + path, { method: 'POST', headers, body: JSON.stringify(body) })
  const project = (await (await post('', { template: 'blank' })).json()) as Project
  const prefix = '/' + project.id + '/'
  const change = { revision: 0, previous: '9:16', aspectRatio: '3:4' }
  assert.equal((await post(prefix + 'ratio', change)).status, 200)
  assert.equal((await post(prefix + 'ratio', change)).status, 409)
  const stale = { revision: 0, aspectRatio: '9:16' }
  assert.equal((await post(prefix + 'generate', { ...stale, prompt: '翻牌', local: true })).status, 409)
  const manual = {
    ...stale,
    mode: 'manual',
    request: '',
    summary: '',
    files: { 'App.tsx': 'export default () => null' },
  }
  assert.equal((await post(prefix + 'save', manual)).status, 409)
  assert.equal((await post(prefix + 'save', { ...manual, files: {} })).status, 400)
  assert.equal(
    (await post(prefix + 'ratio', { ...change, previous: '3:4', aspectRatio: '4:3' })).status,
    200,
  )
  const saved = await post(prefix + 'save', { ...manual, aspectRatio: '4:3' })
  assert.equal(saved.status, 200)
  assert.equal(((await saved.json()) as Project).aspectRatio, '4:3')
  const locked = await post(prefix + 'ratio', { ...change, previous: '4:3', revision: 1 })
  assert.equal(locked.status, 409)
  assert.match(await locked.text(), /已锁定/)
})

test('guest access, CRUD, stale edits, restart persistence and project isolation', async () => {
  mkdirSync('test-results', { recursive: true })
  const directory = mkdtempSync('test-results/db-') + '/data'
  const db = await openStorage('', directory)
  const app = api(db)
  function call(path: string, cookie = '', body?: object) {
    return app.request('http://127.0.0.1/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { host: '127.0.0.1', cookie, 'x-forma': '1', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  const initial = await call('boot')
  const guest = initial.headers.get('set-cookie')!.split(';')[0]
  const stranger = (await call('boot')).headers.get('set-cookie')!.split(';')[0]
  const ledger = (await (await call('projects', guest, { template: 'ledger' })).json()) as Project
  const prefix = 'projects/' + ledger.id + '/'
  assert.equal((await call(prefix + 'view', stranger)).status, 404)
  assert.equal((await call(prefix + 'records', stranger)).status, 404)
  const rows = (await (
    await call(prefix + 'data', guest, { collection: 'tasks', op: 'add', body: { task: 'keep' } })
  ).json()) as any
  assert.equal(rows[0].task, 'keep')
  assert.equal(
    (await call(prefix + 'data', guest, { op: 'update', collection: 'tasks', body: { id: 'foreign' } }))
      .status,
    400,
  )
  const req = {
    revision: 1,
    request: '修改文件',
    replies: [{ question: '', answer: '先保留第一关' }],
    summary: '测试快照',
    files: { 'App.tsx': 'export default function App(){return <p>2</p>}' },
    mode: 'manual',
  }
  assert.equal((await call(prefix + 'save', guest, req)).status, 200)
  assert.equal((await call(prefix + 'save', guest, req)).status, 409)
  assert.equal(
    (await call(prefix + 'save', guest, { ...req, revision: 2, files: { '../App.tsx': 'bad' } })).status,
    400,
  )
  await db.close()
  const again = await openStorage('', directory)
  const restored = (await (
    await api(again).request('http://127.0.0.1/api/' + prefix + 'view', {
      headers: { host: '127.0.0.1', cookie: guest, 'x-forma': '1' },
    })
  ).json()) as Project
  assert.deepEqual(restored.versions[0].replies, req.replies)
  assert.deepEqual(restored.versions[1].replies, [])
  const record = await api(again).request('http://127.0.0.1/api/' + prefix + 'records', {
    headers: { host: '127.0.0.1', cookie: guest, 'x-forma': '1' },
  })
  const data = (await record.json()) as any
  assert.equal(data.find((v: any) => v.id === rows[0].id).body.task, 'keep')
  await again.close()
})

test('预览 v1 不改变 v2 的源码、对话或 AI 输入，后续保存从最新版继续', async (t) => {
  mkdirSync('test-results', { recursive: true })
  const directory = mkdtempSync('test-results/preview-') + '/data'
  let db = await openStorage('', directory)
  t.after(() => db.close())
  let app = api(db)
  const base = { host: '127.0.0.1', 'x-forma': '1' }
  const login = async () => ({
    ...base,
    cookie: (await app.request('/api/boot', { headers: base })).headers.get('set-cookie')!.split(';')[0],
  })
  const headers = await login()
  const post = (path: string, body: object, user = headers) =>
    app.request('/api/projects' + path, { method: 'POST', headers: user, body: JSON.stringify(body) })
  const project = (await (await post('', { template: 'jump' })).json()) as Project
  const path = '/' + project.id + '/'
  const view = async () =>
    (await (await app.request('/api/projects' + path + 'view', { headers })).json()) as Project
  const first = await view()
  const change = {
    revision: 1,
    mode: 'manual',
    request: '只在第二版出现',
    summary: '第二版',
    actions: ['第二版的操作'],
    replies: [{ question: '要加什么？', answer: '第二版的回答' }],
    files: { 'App.tsx': 'export default () => <b>two</b>' },
  }
  assert.equal((await post(path + 'save', change)).status, 200)
  const second = await view()
  const snapshot = (n: number, user = headers) =>
    app.request('/api/projects' + path + 'version/' + n, { headers: user })
  assert.equal((await snapshot(1, await login())).status, 404)
  assert.equal((await snapshot(3)).status, 404)
  const prompt = (p: Project) => new AgentTask(p, '继续修改').prepare(0).prompt
  const before = prompt(second)
  assert.ok(before.includes(change.request))
  assert.deepEqual(await (await snapshot(1)).json(), first.files)
  assert.deepEqual(await view(), second)
  assert.equal((await post(path + 'switch', { revision: 2, target: 1 })).status, 409)
  assert.equal((await post(path + 'save', change)).status, 409)
  assert.equal((await post(path + 'save', { ...change, revision: 2, mode: 'restore' })).status, 409)
  await db.close()
  db = await openStorage('', directory)
  app = api(db)
  const reopened = await view()
  assert.deepEqual(reopened, second)
  assert.equal(prompt(reopened), before)
  assert.equal(prompt({ ...reopened, revision: 1 }), before, '版本号不能筛掉整段对话')
  const edit = {
    ...change,
    revision: 2,
    request: '从最新保存的游戏继续修改',
    summary: '第三版',
    replies: [],
    actions: [],
    files: { 'App.tsx': 'export default () => <b>three</b>' },
  }
  const writes = await Promise.all([post(path + 'save', edit), post(path + 'save', edit)])
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409])
  const third = await view()
  assert.equal(third.revision, 3)
  assert.deepEqual(third.files, edit.files)
  assert.deepEqual(
    third.versionHistory.map((v) => v.revision),
    [3, 2, 1],
  )
  assert.deepEqual(
    third.versions.map((v) => v.revision),
    [3, 2, 1],
  )
  assert.deepEqual(
    third.conversation,
    [1, 2, 3].map((revision) => ({ kind: 'version', revision })),
  )
  assert.equal(third.versions[0].parentRevision, 2)
  assert.ok(prompt(third).includes(edit.request))
  assert.ok(prompt(third).includes(change.request))
  const legacy = {
    ...third,
    versions: third.versions.map((v) => (v.revision === 3 ? { ...v, parentRevision: 1 } : v)),
  }
  assert.equal(prompt(legacy), prompt(third), '旧分支关系不能改变模型输入')
})

test('项目对话按发生顺序保留停止记录与修改，超过 50 轮仍可回看', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  let p = await db.create('owner', 'blank')
  const stop = async (id: string) =>
    db.recordStop(p, {
      id,
      revision: p.revision,
      request: '停止 ' + id,
      replies: [],
      actions: ['保留操作 ' + id],
    })
  await stop('before')
  for (let i = 1; i <= 52; i++) {
    p = await db.save(p, {
      revision: p.revision,
      summary: '完成' + i,
      request: '需求' + i,
      mode: 'manual',
      actions: [],
      files: { 'App.tsx': 'export default () => ' + i },
    })
  }
  await stop('on52')
  await db.snapshot(p, 1)
  await stop('afterPreview')
  const full = await db.detail(p)
  assert.equal(full.versions.length, 52)
  assert.equal(full.conversation.length, 55)
  assert.deepEqual(full.conversation[0], { kind: 'stopped', id: 'before' })
  assert.deepEqual(
    full.conversation.slice(-5).map((e) => (e.kind === 'stopped' ? e.id : e.kind + e.revision)),
    ['version50', 'version51', 'version52', 'on52', 'afterPreview'],
  )
  assert.deepEqual(
    full.stopped?.map((t) => t.id),
    ['before', 'on52', 'afterPreview'],
  )
  assert.ok(!new AgentTask(full, '新消息').prepare(0).prompt.includes('停止'))
  for (const id of ['first', 'second']) {
    const task = new AgentTask(await db.detail(p), '本轮要求 ' + id)
    task.files[id + '.ts'] = 'export const value = 1'
    await db.recordStop(
      p,
      {
        id,
        revision: p.revision,
        request: task.request,
        actions: [],
        replies: [],
      },
      task.checkpoint(id),
    )
  }
  const resumed = new AgentTask(await db.detail(p), '继续')
  const { history, work } = JSON.parse(resumed.prepare(0).prompt)
  assert.deepEqual(
    history.slice(52).map((h: { request: string }) => h.request),
    ['本轮要求 first', '本轮要求 second'],
  )
  assert.equal(work.goal, '本轮要求 first')
  assert.deepEqual(resumed.changes(), { 'first.ts': '新增', 'second.ts': '新增' })
  await assert.rejects(
    db.save(
      p,
      {
        revision: p.revision,
        request: '过期页面',
        mode: 'manual',
        summary: '旧草稿',
        actions: [],
        files: full.files,
      },
      'first',
    ),
    /项目已经在别处更新/,
  )
  const next = await db.save(
    p,
    {
      revision: p.revision,
      request: '保存草稿',
      mode: 'manual',
      summary: '手动提交',
      actions: [],
      files: resumed.files,
    },
    'second',
  )
  assert.equal((await db.detail(next)).agentDraft, undefined)
  assert.deepEqual((await db.detail(await db.create('owner', 'blank'))).conversation, [])
  await db.remove(p)
})

test('checks and paused drafts belong to their session, project, revision and one-time id', async () => {
  const sessions = new AgentSessions()
  const project: Project = {
    id: 'one',
    aspectRatio: '4:3',
    name: '测试',
    revision: 1,
    updated: '',
    files: { 'App.tsx': 'base' },
    versions: [],
    versionHistory: [],
    conversation: [],
  }
  const key = 'owner:one'
  const task = new AgentTask(project, '修改页面')
  task.files['App.tsx'] = 'scratch'
  const info = sessions.pause(key, task, new Pause('ask', '请说明颜色'))
  assert.equal(sessions.view('other:one', project), undefined)
  assert.throws(() => sessions.take('owner:two', project, info.id), /过期/)
  assert.throws(() => sessions.take(key, project, 'wrong-id'), /过期/)
  assert.equal(sessions.take(key, project, info.id).task.files['App.tsx'], 'scratch')
  assert.throws(() => sessions.take(key, project, info.id), /过期/)
  assert.equal(project.files['App.tsx'], 'base')
  sessions.pause(key, task, new Pause('time', '暂停'))
  assert.equal(sessions.view(key, { ...project, revision: 2 }), undefined)
  const expired = sessions.pause(key, task, new Pause('time', '暂停'))
  expired.expires = Date.now() - 1
  assert.equal(sessions.view(key, project), undefined)
  let check: AgentCheck | undefined
  const verify = sessions.checker(key, async (msg) => {
    check = msg
  })
  const abort = new AbortController()
  const done = verify('preview', task.files, abort.signal)
  const id = check!.id
  assert.throws(() => sessions.report('other:one', id), /不存在/)
  assert.throws(() => sessions.report(key, 'wrong-id'), /不存在/)
  sessions.report(key, id, '检查错误')
  assert.equal(await done, '检查错误')
  assert.throws(() => sessions.report(key, id), /不存在/)
  const waiting = verify('build', task.files, abort.signal)
  abort.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
  assert.throws(() => sessions.report(key, check!.id), /不存在/)
})

test('提问只保存问答，重开能看到原文，未生成的对话项目不复用且按访客隔离', async (t) => {
  mkdirSync('test-results', { recursive: true })
  const directory = mkdtempSync('test-results/chat-') + '/pg'
  let db = await openStorage('', directory)
  t.after(() => db.close())
  let requests = 0
  let app = api(db, async () => {
    if (++requests > 1) throw Error('文本回答后不应继续调用')
    return textReply('这是 2D 像素风', '角色扮演游戏。\n战斗采用回合制。')
  })
  const initial = { host: '127.0.0.1', 'x-forma': '1' }
  const boot = await app.request('/api/boot', { headers: initial })
  const headers = { ...initial, cookie: boot.headers.get('set-cookie')!.split(';')[0] }
  const post = (url: string, data: unknown) =>
    app.request('/api/projects' + url, { method: 'POST', headers, body: JSON.stringify(data) })
  const create = async () => (await (await post('', { template: 'blank' })).json()) as Project
  const p = await create()
  const url = '/api/projects/' + p.id + '/view'
  const view = async () => (await (await app.request(url, { headers })).json()) as Project
  const prompt = '你觉得仙剑奇侠传1是一款什么游戏？我问的是形式，比如横版、3A、像素。'
  const runId = randomUUID()
  const response = await post('/' + p.id + '/generate', { prompt, revision: 0, runId })
  const events = await response.text()
  assert.equal(requests, 1)
  assert.match(events, /"type":"sync"/)
  assert.doesNotMatch(events, /校正工具|private thoughts|预检|暂停/)
  const after = await view()
  assert.equal(after.revision, 0)
  assert.deepEqual(after.files, {})
  assert.deepEqual(after.versions, [])
  assert.equal(after.conversation.length, 1)
  const status = (await (await app.request('/api/boot', { headers })).json()) as Boot
  assert.equal(status.projects[0].hasConversation, true)
  assert.deepEqual(after.conversation[0], {
    kind: 'chat',
    id: runId,
    revision: 0,
    request: prompt,
    replies: [],
    actions: [],
    answer: '这是 2D 像素风角色扮演游戏。\n战斗采用回合制。',
  })
  const outsider = await app.request('/api/boot', { headers: initial })
  assert.equal(
    (
      await app.request(url, {
        headers: { ...initial, cookie: outsider.headers.get('set-cookie')!.split(';')[0] },
      })
    ).status,
    404,
  )
  assert.notEqual((await create()).id, p.id)
  await db.close()
  db = await openStorage('', directory)
  app = api(db)
  assert.deepEqual(await view(), after)
  // 同一个任务的同步重放不能重复保存用户的提问。
  const first = after.conversation[0]
  assert(first.kind === 'chat')
  await db.recordAnswer(p, first)
  assert.deepEqual((await view()).conversation, after.conversation)
  assert.equal((await post('/' + p.id + '/delete', {})).status, 200)
  assert.equal((await app.request(url, { headers })).status, 404)
})

function readEvents(response: Response) {
  assert.equal(response.status, 200)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  async function until<T extends EventData['type']>(type: T) {
    for (;;) {
      const split = buffer.indexOf('\n\n')
      if (split < 0) {
        const part = await reader.read()
        assert(!part.done, 'stream ended before ' + type)
        buffer += decoder.decode(part.value, { stream: true })
        continue
      }
      const line = buffer.slice(0, split)
      buffer = buffer.slice(split + 2)
      if (!line.startsWith('data:')) continue
      const event = JSON.parse(line.slice(5)) as EventData
      if (event.type === 'error') throw Error(event.text)
      if (event.type === type) return event as Extract<EventData, { type: T }>
    }
  }
  return { until, close: () => reader.cancel() }
}

test(
  '关页继续后续推理，刷新接回同一任务，跨工作区不可见，无页面也只保存一次',
  { timeout: 20000 },
  async (t) => {
    const db = await openStorage('', 'memory://')
    t.after(() => db.close())
    let calls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let acceptCheck!: () => void
    const checking = new Promise<void>((resolve) => {
      acceptCheck = resolve
    })
    let checks = 0
    const app = api(
      db,
      async (_url, init) => {
        if (isDecision(init)) return reply(startExecution)
        if (++calls === 1) {
          await gate
          return reply(write)
        }
        assert.equal(calls, 2)
        return reply(finish)
      },
      () => async (kind, files) => {
        checks++
        assert.equal(kind, 'preview')
        assert(files['App.tsx'])
        await checking
        return undefined
      },
    )
    const headers = { host: '127.0.0.1', 'x-forma': '1' }
    const account = async () => ({
      ...headers,
      cookie: (await app.request('/api/boot', { headers })).headers.get('set-cookie')!.split(';')[0],
    })
    const owner = await account(),
      outsider = await account()
    const post = (path: string, body: unknown, user = owner) =>
      app.request('/api/projects' + path, { method: 'POST', headers: user, body: JSON.stringify(body) })
    const p = (await (await post('', { template: 'blank' })).json()) as Project
    const route = '/' + p.id
    const view = async () =>
      (await (await app.request('/api/projects' + route + '/view', { headers: owner })).json()) as Project
    const id = randomUUID()
    const path = '/api/projects' + route + '/events/' + id
    const data = { revision: 0, prompt: '修改骑马跳跃高度', runId: id }
    const first = readEvents(await post(route + '/generate', data))
    assert.equal((await first.until('snapshot')).task.request, data.prompt)
    await first.until('step')
    while (!calls) await delay(1)
    await first.close()
    release()
    for (let i = 0; i < 120 && !checks; i++) await delay(10)
    const project = await view()
    assert.equal(project.active?.id, id)
    assert(project.active.actions.includes('创建 App.tsx'))
    assert.equal(project.revision, 0)
    assert.equal(calls, 2, '离开页面后应直接开始下一轮')
    assert.equal(checks, 1, '无人查看时也要启动预检')
    const boot = async (headers = owner) =>
      (await (await app.request('/api/boot', { headers })).json()) as Boot
    assert.equal((await boot()).runningProjectId, p.id)
    assert.equal((await boot(outsider)).runningProjectId, undefined)
    const empty = (await (await post('', { template: 'blank' })).json()) as Project
    assert.notEqual(empty.id, p.id, '不能复用正在后台执行的项目')
    assert.equal((await post(route + '/generate', data)).status, 429)
    assert.equal((await app.request(path, { headers: outsider })).status, 404)
    assert.equal((await post(route + '/stop', { id }, outsider)).status, 404)
    const second = readEvents(await app.request(path, { headers: owner }))
    const snap = await second.until('snapshot')
    assert.equal(snap.task.request, data.prompt)
    assert.deepEqual(snap.task.actions, project.active.actions)
    assert.equal((await post(route + '/check', { id: randomUUID() })).status, 409)
    await second.close()
    acceptCheck()
    for (let i = 0; i < 120 && (await view()).active; i++) await delay(10)
    const saved = await view()
    assert.equal(checks, 1)
    assert.equal((await boot()).runningProjectId, undefined)
    assert.equal(saved.active, undefined)
    assert.equal(saved.revision, 1)
    assert.equal(saved.versions[0].request, data.prompt)
    assert(saved.versions[0].actions.includes('创建 App.tsx'))
    assert(saved.versions[0].actions.includes('编译和预览通过'))
    assert.equal(saved.versions.length, 1)
    assert.equal(calls, 2)
    const late = readEvents(await app.request(path, { headers: owner }))
    await late.until('sync')
    assert.equal((await view()).revision, 1)
  },
)

test(
  '停止后保存需求、最新补充和操作记录，重开数据库仍能查看，且不产生新版本',
  { timeout: 25000 },
  async (t) => {
    mkdirSync('test-results', { recursive: true })
    const directory = mkdtempSync('test-results/stopped-') + '/pg'
    let db = await openStorage('', directory)
    t.after(() => db.close())
    let requests = 0
    let cancelled = false
    const app = api(db, async (_url, init) => {
      if (isDecision(init)) return reply(startExecution)
      if (++requests === 1) return reply(['ask_user', { question: '修改哪里？' }])
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            cancelled = true
            reject(init.signal!.reason)
          },
          { once: true },
        )
      })
    })
    const initial = { host: '127.0.0.1', 'x-forma': '1' }
    const boot = await app.request('/api/boot', { headers: initial })
    const headers = { ...initial, cookie: boot.headers.get('set-cookie')!.split(';')[0] }
    const post = (path: string, body: unknown) =>
      app.request('/api/projects' + path, { headers, method: 'POST', body: JSON.stringify(body) })
    const p = (await (await post('', { template: 'jump' })).json()) as Project
    const path = '/' + p.id
    const view = async (server = app) =>
      (await (await server.request('/api/projects' + path + '/view', { headers })).json()) as Project
    const prompt = '调整难度'
    const replyText = '只调第二关，保留角色升级'
    const first = readEvents(
      await post(path + '/generate', { runId: randomUUID(), revision: p.revision, prompt }),
    )
    const paused = (await first.until('paused')).paused
    assert.equal((await app.request('/api/projects' + path + '/version/1', { headers })).status, 200)
    const runId = randomUUID()
    const body = { revision: p.revision, runId, resume: paused.id, prompt: replyText, hasReply: true }
    const second = readEvents(await post(path + '/generate', body))
    const snap = await second.until('snapshot')
    assert.equal((await app.request('/api/projects' + path + '/version/1', { headers })).status, 200)
    assert.equal(snap.task.replies[0].answer, replyText)
    while (requests < 2) await delay(1)
    assert.equal((await post(path + '/stop', { id: randomUUID() })).status, 200)
    assert.equal((await view()).active?.id, runId)
    await post(path + '/stop', { id: runId })
    const event = await second.until('stopped')
    assert(cancelled)
    assert.equal(event.task?.request, prompt)
    assert.deepEqual(event.task?.replies, [{ question: '修改哪里？', answer: replyText }])
    assert(event.task?.actions.some((item) => item.includes('继续执行')))
    await post(path + '/stop', { id: runId })
    const before = await view()
    assert.equal(before.active, undefined)
    assert.equal(before.paused, undefined)
    assert.deepEqual(before.stopped, [event.task])
    assert.equal(before.revision, p.revision)
    assert.equal(before.versions.length, 1)
    await db.close()
    db = await openStorage('', directory)
    const reopened = await view(api(db))
    assert.deepEqual(reopened.stopped, before.stopped)
    assert.equal(reopened.revision, p.revision)
    assert.equal(requests, 2)
  },
)

test('关闭最后一个页面不会取消后台任务，显式停止仍可立即取消，旧草稿协议保持原行为', async () => {
  for (const id of [randomUUID(), '']) {
    const state = { id, request: '测试', actions: [], replies: [], progress: '准备' }
    const run = new AgentRun('game', state)
    const disconnect = new AbortController()
    const watching = run.watch(
      {
        writeSSE: async () => {},
        onAbort: () => {},
        aborted: false,
      } as unknown as Parameters<AgentRun['watch']>[0],
      disconnect.signal,
    )
    assert.equal(run.observed, true)
    disconnect.abort()
    await watching
    assert.equal(run.observed, false)
    assert.equal(run.signal.aborted, !id)
    run.stop()
    assert.equal(run.signal.aborted, true)
    run.finish()
  }
})

test(
  '停止后保留文件、计划与检查上下文，重启后问答不丢草稿，续写只提交预检成功的新版本',
  { timeout: 45000 },
  async (t) => {
    mkdirSync('test-results', { recursive: true })
    const directory = mkdtempSync('test-results/draft-') + '/pg'
    let db = await openStorage('', directory)
    t.after(() => db.close())
    const base = { 'App.tsx': 'export default () => <p>baseline-only</p>', 'old.ts': 'export const old=1' }
    const draft = {
      'App.tsx': 'export default () => <p>draft-only</p>',
      'game/logic.ts': 'export const range=42',
    }
    const prompt = '缩短触发距离，人物相距太远时不要战斗'
    const plan = ['修改距离判定', '验证并提交']
    const contexts: any[] = []
    let started!: () => void
    const waiting = new Promise<void>((resolve) => {
      started = resolve
    })
    let checks = 0
    const transport: typeof fetch = async (_url, init) => {
      const ctx = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
      contexts.push(ctx)
      if (ctx.request === '先说说思路') return textReply('可以检查角色碰撞范围。')
      if (ctx.request === '先分析，别动代码') {
        if (isDecision(init)) return reply(['analyze_project', {}])
        return textReply('草稿里距离是 42。')
      }
      if (isDecision(init)) return reply(startExecution)
      if (ctx.request === '再缩小一点')
        return reply(['edit_file', { path: 'game/logic.ts', before: '42', after: '24' }], finish)
      if (!ctx.plan.length)
        return reply(
          ['update_plan', { steps: plan }],
          ['write_file', { path: 'App.tsx', content: draft['App.tsx'] }],
          ['write_file', { path: 'game/logic.ts', content: draft['game/logic.ts'] }],
          ['delete_file', { path: 'old.ts' }],
          ['run_preview', {}],
        )
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        started()
      })
    }
    const build = () =>
      api(db, transport, () => async () => (++checks === 1 ? '角色距离检查未通过' : undefined))
    let app = build()
    const auth = { host: '127.0.0.1', 'x-forma': '1' }
    const login = async () => ({
      ...auth,
      cookie: (await app.request('/api/boot', { headers: auth })).headers.get('set-cookie')!.split(';')[0],
    })
    const headers = await login()
    const post = (path: string, body: object) =>
      app.request('/api/projects' + path, { headers, method: 'POST', body: JSON.stringify(body) })
    const p = (await (await post('', { template: 'blank', aspectRatio: '16:9' })).json()) as Project
    const path = '/' + p.id + '/'
    const view = async () =>
      (await (await app.request('/api/projects' + path + 'view', { headers })).json()) as Project
    const initial = { revision: 0, mode: 'manual', request: '最初需求', summary: '基线', files: base }
    assert.equal((await post(path + 'save', initial)).status, 200)
    const send = async (prompt: string, runId = randomUUID()) =>
      (await post(path + 'generate', { revision: 1, prompt, runId })).text()
    const id = randomUUID()
    const running = send(prompt, id)
    await waiting
    assert.deepEqual(contexts.at(-1).project.files, draft)
    await post(path + 'stop', { id })
    assert.match(await running, /"type":"stopped"/)
    const stopped = await view()
    assert.equal(stopped.revision, 1)
    assert.deepEqual(stopped.files, base)
    assert.deepEqual(stopped.agentDraft?.files, draft)
    assert.deepEqual(stopped.agentDraft?.plan, plan)
    assert.equal(stopped.agentDraft?.diagnostic, '角色距离检查未通过')
    assert.equal(stopped.agentDraft?.check, 'failed')
    assert.equal(stopped.paused, undefined)
    const published = await post(path + 'publish', { name: '距离测试', description: '正式版', revision: 1 })
    assert.equal(published.status, 200)
    const release = (await published.json()) as { id: string }
    const play = await app.request('/api/games/' + release.id + '/play', { headers })
    const output = await play.text()
    assert.match(output, /baseline-only/)
    assert.doesNotMatch(output, /draft-only/)
    assert.equal(
      (await app.request('/api/projects' + path + 'view', { headers: await login() })).status,
      404,
    )
    await db.close()
    db = await openStorage('', directory)
    app = build()
    assert.deepEqual((await view()).agentDraft, stopped.agentDraft)
    assert.equal(
      (await post(path + 'save', { ...initial, revision: 1 })).status,
      409,
      '旧标签页不应静默覆盖工作草稿',
    )
    assert.match(await send('先说说思路'), /"type":"sync"/)
    assert(contexts.at(-1).history.some((h: any) => h.request === prompt))
    assert(!JSON.stringify(contexts.at(-1)).includes('export const range'))
    assert.match(await send('先分析，别动代码'), /"type":"sync"/)
    assert.deepEqual(contexts.at(-1).project.files, draft)
    assert.deepEqual((await view()).agentDraft, stopped.agentDraft)
    assert.match(await send('再缩小一点'), /"type":"sync"/)
    const ctx = contexts.at(-1)
    assert.deepEqual(ctx.project.files, draft)
    assert.deepEqual(ctx.changes, { 'App.tsx': '修改', 'game/logic.ts': '新增', 'old.ts': '删除' })
    assert.deepEqual(ctx.plan, plan)
    assert.equal(ctx.diagnostic, '角色距离检查未通过')
    assert.equal(ctx.check, 'unchecked')
    assert(ctx.history.some((h: any) => h.request === prompt))
    assert.equal(checks, 2)
    const saved = await view()
    assert.equal(saved.revision, 2)
    assert.equal(saved.agentDraft, undefined)
    assert(!new AgentTask(saved, '再来').prepare(0).prompt.includes('"kind":"stopped"'))
    assert.equal(saved.files['game/logic.ts'], 'export const range=24')
    assert.equal(saved.files['old.ts'], undefined)
    assert.equal(saved.stopped?.[0].request, prompt)
    assert.deepEqual(await db.snapshot(p, 1), base)
  },
)
