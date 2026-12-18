import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStorage } from '../server/storage'
import { api } from '../server/api'
import { mkdirSync, mkdtempSync } from 'node:fs'
import type { Boot, AgentCheck, Project } from '../shared/model'
import { AgentSessions } from '../server/agent-sessions'
import { AgentTask } from '../server/agent-context'
import { Pause } from '../server/agent-tools'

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
