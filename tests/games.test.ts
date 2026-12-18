import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { setTimeout as delay } from 'node:timers/promises'
import type { CommunitySnapshot } from '../shared/community'
import { openStorage } from '../server/storage'
import { api } from '../server/api'
import type { Game, Player, Project, Release, Row } from '../shared/model'

test('发布快照、访客权限、按游戏隔离存档、下线恢复和删除', async (t) => {
  mkdirSync('test-results', { recursive: true })
  const dir = mkdtempSync('test-results/game-store-') + '/data'
  let db = await openStorage('', dir)
  let app = api(db)
  t.after(() => db.close())
  async function call(path: string, cookie = '', data?: object, status = 200) {
    const r = await app.request('http://127.0.0.1/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { host: '127.0.0.1', cookie, 'x-forma': '1', 'content-type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    })
    assert.equal(r.status, status, path + ' returned ' + r.status)
    return r
  }
  async function json<T>(path: string, cookie: string, data?: object) {
    return (await (await call(path, cookie, data)).json()) as T
  }
  async function session() {
    const boot = await call('boot')
    return boot.headers.get('set-cookie')!.split(';')[0]
  }
  const author = await session(),
    guest = await session(),
    other = await session()
  const project = await json<Project>('projects', author, { template: 'pairs', aspectRatio: '16:9' })
  const p = 'projects/' + project.id + '/'
  const publish = { name: '翻牌挑战', revision: 1, description: '配对' }
  const select = { revision: 1, previous: '16:9', aspectRatio: '4:3' }
  await call(p + 'ratio', guest, select, 404)
  await call(p + 'ratio', author, { ...select, aspectRatio: '4:5' }, 400)
  await call(p + 'ratio', author, select, 409)
  assert.equal((await json<Project>(p + 'view', author)).aspectRatio, '16:9')
  await call(p + 'publish', guest, publish, 404)
  await call(p + 'publish', author, { ...publish, revision: 0 }, 400)
  const live = await json<Release>(p + 'publish', author, publish)
  const g = 'games/' + live.id + '/'
  const community = <T = CommunitySnapshot>(request: object) =>
    json<T>('games/pairs/community', guest, { revision: 1, request })
  const { roundId } = await community<{ roundId: string }>({ op: 'start' })
  const played = delay(250) // 真实模板声明至少 200ms 才能结算。
  const result = { op: 'finish', roundId, scores: { level: 2 }, stats: { players: 1, clears: 1, moves: 9 } }
  const feed = () => json<Game[]>('games', guest)
  const one = async () => (await feed()).find((x) => x.id === live.id)!
  assert.equal(live.aspectRatio, '16:9')
  await call(p + 'ratio', author, select, 409)
  await call(p + 'publish', author, { ...publish, aspectRatio: '4:3' }, 409)
  assert.equal((await json<Release>(p + 'publish', author, publish)).aspectRatio, '16:9')
  assert.equal((await one()).aspectRatio, '16:9')
  assert.equal((await json<Release>(g + 'play', guest)).aspectRatio, '16:9')
  assert.equal((await one()).projectId, null)
  assert(!JSON.stringify(await one()).includes('owner_key'))
  await call(p + 'view', guest, undefined, 404)
  await call(g + 'play', '', undefined, 403)
  const list = { op: 'list', collection: 'custom_bag' }
  const item = { stage: 8, bag: [{ sku: 'blue-coin', count: 7 }], extra: { hit: 0 } }
  const save = { ...list, op: 'add', body: item }
  const records = (viewer: string, request: object = list, revision = 1, game = g) =>
    json<(Row & typeof item)[]>(game + 'data', viewer, { revision, request })
  const [state] = await records(guest, save)
  assert.deepEqual(state.bag, item.bag)
  assert.deepEqual(await records(other), [])
  assert.deepEqual(await records(author), [])
  assert.deepEqual(await records(guest, list, 1, 'games/jump/'), [])
  assert.deepEqual(await json(p + 'records', author), [])
  await call(g + 'data', other, { revision: 1, request: { ...save, id: state.id, op: 'update' } }, 404)
  await call(g + 'data', other, { revision: 1, request: { ...list, id: state.id, op: 'remove' } }, 404)
  await call(g + 'data', guest, { revision: 1, request: { ...save, body: { id: state.id } } }, 400)
  await records(guest, { ...save, id: state.id, op: 'update', body: { stage: 9 } })
  await call(p + 'data', author, save)
  assert.equal((await records(author)).length, 0)
  await call(g + 'activity', author, { action: 'follow', value: true }, 400)
  for (const action of ['follow', 'liked', 'liked', 'favorite', 'played'])
    await call(g + 'activity', guest, { action, value: true })
  const game = await one()
  assert(game.following && game.favorite && game.played)
  assert.equal(game.likes, 1)
  const nick = await json<Player>('profile', author, { nickname: '测试作者' })
  assert.equal((await one()).author, nick.nickname)
  assert.equal((await one()).authorId, nick.id)
  const before = await json(g + 'play', guest)
  await played
  await community(result)
  const change = {
    revision: 1,
    request: 'do-not-publish-this',
    summary: 'updated',
    files: { 'App.tsx': 'export default function App(){return <b>game-v2</b>}' },
    mode: 'manual',
  }
  await call(p + 'save', author, change)
  assert.deepEqual(await json(g + 'play', guest), before)
  await call(p + 'publish', author, publish, 409)
  const v2 = await json<Release>(p + 'publish', author, { ...publish, revision: 2 })
  assert.equal(v2.id, live.id)
  const output = JSON.stringify(await json(g + 'play', guest))
  assert(output.includes('game-v2') && !output.includes('do-not-publish-this'))
  await call(p + 'version/1', author)
  await call(p + 'switch', author, { revision: 2, target: 1 }, 409)
  assert.equal(JSON.stringify(await json(g + 'play', guest)), output)
  assert.equal((await records(guest, list, 2))[0].stage, 9)
  assert.equal((await json<Row[]>(p + 'records', author)).length, 1)
  await call(p + 'publish', author, publish, 409)
  assert.equal((await json<Project>(p + 'view', author)).revision, 2)
  await call(g + 'data', guest, { revision: 1, request: list }, 409)
  await call(p + 'unpublish', guest, {}, 404)
  await call(p + 'unpublish', author, {})
  await call(p + 'ratio', author, { ...select, revision: 2 }, 409)
  assert.equal(await one(), undefined)
  await call(g + 'play', guest, undefined, 404)
  await call(g + 'data', guest, { revision: 2, request: list }, 404)
  await call(p + 'publish', author, { ...publish, revision: 2 })
  const empty = await json<Project>('projects', author, { template: 'blank' })
  const legacy = await json<Project>('projects', author, { template: 'tasks' })
  const old = 'projects/' + legacy.id + '/'
  const copied = await json<Project>('projects', author, { template: 'jump' })
  const copyPath = 'projects/' + copied.id + '/'
  await call(copyPath + 'save', author, change)
  await db.close()
  const raw = new PGlite(dir)
  try {
    await raw.query('UPDATE forma_projects SET aspect_ratio=NULL WHERE id=$1', [empty.id])
    // 旧工作台曾将 v2 项目切回 v1，重启后编辑器应使用最新保存的源码。
    await raw.query('UPDATE forma_projects SET revision=1 WHERE id=$1', [project.id])
    // 模拟旧版工作台把 v1 复制成 v3 的旧数据，升级后仍能访问原有的三个编号。
    await raw.query('UPDATE forma_versions SET parent_revision=NULL WHERE project_id=$1', [copied.id])
    await raw.query(
      `INSERT INTO forma_versions(project_id, revision, request, summary, mode, files, actions)
      SELECT project_id, 3, '恢复至 v1', '旧版副本', 'restore', files, actions
      FROM forma_versions WHERE project_id=$1 AND revision=1`,
      [copied.id],
    )
    await raw.query('UPDATE forma_projects SET revision=3 WHERE id=$1', [copied.id])
    const tables = await raw.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname='public' and tablename like 'game_%'",
    )
    assert.deepEqual(tables.rows.map((t) => t.tablename).sort(), [
      'game_activity',
      'game_follows',
      'game_players',
      'game_releases',
      'game_rounds',
      'game_saves',
      'game_scores',
      'game_stats',
    ])
    const indexes = await raw.query(
      "select indexname from pg_indexes where indexname in ('game_visible','game_slot','game_liked','game_board_scores')",
    )
    assert.equal(indexes.rows.length, 4)
    const seed = await raw.query('select id from game_releases where project_id is null')
    assert.equal(seed.rows.length, 3)
  } finally {
    await raw.close()
  }
  db = await openStorage('', dir)
  app = api(db)
  const afterRestart = await community(result)
  assert.equal(afterRestart.boards.level.myScore, 2)
  assert.deepEqual(afterRestart.totals, { players: 1, clears: 1, moves: 9 })
  const oldCopy = await json<Project>(copyPath + 'view', author)
  assert.deepEqual(
    oldCopy.versions.map((v) => v.revision),
    [3, 2, 1],
  )
  assert.deepEqual(
    oldCopy.versionHistory.map((v) => v.parentRevision),
    [1, 1, 0],
  )
  assert.deepEqual(await json(copyPath + 'version/1', author), oldCopy.files)
  assert.deepEqual(await json(copyPath + 'view', author), oldCopy)
  assert.equal((await json<Project>(p + 'view', author)).revision, 2)
  assert.equal((await one()).revision, 2)
  assert.equal((await one()).aspectRatio, '16:9')
  assert.equal((await json<Project>(p + 'view', author)).aspectRatio, '16:9')
  assert.equal((await json<Project>('projects/' + empty.id + '/view', author)).aspectRatio, '9:16')
  assert.equal((await json<Project>(old + 'view', author)).aspectRatio, null)
  await call(old + 'publish', author, publish, 400)
  await call(old + 'publish', author, { ...publish, aspectRatio: '3:4' })
  assert.equal((await json<Project>(old + 'view', author)).aspectRatio, '3:4')
  await call(old + 'publish', author, { ...publish, aspectRatio: '4:3' }, 409)
  await call(old + 'ratio', author, { ...select, previous: '3:4' }, 409)
  const progress = await records(guest, list, 2)
  assert.deepEqual(progress, [{ ...item, id: state.id, stage: 9 }])
  assert((await one()).following)
  await call(p + 'save', author, { ...change, revision: 2, files: { 'App.tsx': 'const = 4' } })
  await call(p + 'publish', author, { ...publish, revision: 3 }, 400)
  assert.equal((await one()).revision, 2)
  await call(p + 'delete', author, {})
  await call(g + 'play', guest, undefined, 404)
})
