import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { openStorage } from '../server/storage'
import { api } from '../server/api'
import type { Project, Release } from '../shared/model'
import type { CommunitySnapshot } from '../shared/community'

const rules = {
  season: 1,
  boards: { points: { order: 'desc', max: 10000 }, time: { order: 'asc', min: 1 } },
  stats: { rounds: { type: 'count' }, people: { type: 'players' }, coins: { type: 'sum', max: 500 } },
}
async function setup(t: TestContext) {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const app = api(db)
  const headers = { host: '127.0.0.1', 'x-forma': '1', 'content-type': 'application/json' }
  async function browser(nickname: string) {
    const boot = await app.request('/api/boot', { headers })
    const cookie = boot.headers.get('set-cookie')!.split(';')[0]
    async function post<T>(path: string, body: object, expected = 200) {
      const res = await app.request('/api/' + path, {
        method: 'POST',
        headers: { ...headers, cookie },
        body: JSON.stringify(body),
      })
      const text = await res.text()
      assert.equal(res.status, expected, path + ' ' + text.slice(0, 180))
      return JSON.parse(text) as T
    }
    await post('profile', { nickname })
    return post
  }
  const a = await browser('苹果')
  const b = await browser('葡萄')
  const project = await a<Project>('projects', { template: 'blank', aspectRatio: '4:3' })
  const path = 'projects/' + project.id + '/'
  async function publish(revision: number, config: object = rules, expected = 200) {
    await a(path + 'save', {
      revision: revision - 1,
      request: '测试',
      summary: '加入排行榜',
      mode: 'manual',
      files: {
        'App.tsx': 'export default function App(){return <main>挑战</main>}',
        'platform.json': JSON.stringify(config),
      },
    })
    return a<Release>(path + 'publish', { revision, name: '挑战', description: '' }, expected)
  }
  const game = await publish(1)
  const endpoint = 'games/' + game.id + '/community'
  const send = (as: typeof a, request: object, expected = 200, revision = 1) =>
    as<CommunitySnapshot>(endpoint, { revision, request }, expected)
  const start = async (as: typeof a, revision = 1) =>
    (await as<{ roundId: string }>(endpoint, { revision, request: { op: 'start' } })).roundId
  const read = (as: typeof a, revision = 1) => send(as, { op: 'read' }, 200, revision)
  return { a, b, path, publish, game, start, send, read, browser }
}

test('一局结算多个榜单与统计项，跨玩家只共享排名和汇总，个人最佳按照声明的方向更新', async (t) => {
  const { a, b, read, start, send } = await setup(t)
  const empty = await read(a)
  assert.deepEqual(empty.boards.points.rankings, [])
  assert.equal(empty.boards.points.myRank, null)
  assert.deepEqual(empty.totals, { rounds: 0, people: 0, coins: 0 })
  for (const [player, points, time, coins] of [
    [a, 20, 18, 7],
    [b, 30, 20, 3],
    [a, 14, 17, 12],
  ] as const) {
    const roundId = await start(player)
    await send(player, {
      op: 'finish',
      roundId,
      scores: { points, time },
      stats: { rounds: 1, people: 1, coins },
    })
  }
  const current = await read(a)
  assert.deepEqual(current.boards.points, {
    rankings: [
      { rank: 1, nickname: '葡萄', score: 30, isMe: false },
      { rank: 2, nickname: '苹果', score: 20, isMe: true },
    ],
    myRank: 2,
    myScore: 20,
    totalPlayers: 2,
  })
  assert.equal(current.boards.time.myRank, 1)
  assert.equal(current.boards.time.myScore, 17)
  assert.deepEqual(current.totals, { rounds: 3, people: 2, coins: 22 })
  assert.equal((await read(b)).boards.points.myRank, 1)
})

test('前 20 条之外仍可查个人名次，重名不合并，同分并列且先达到者先显示', async (t) => {
  const { a, read, send, start, browser } = await setup(t)
  await send(a, { op: 'finish', roundId: await start(a), scores: { points: 1 } })
  for (let i = 0; i < 21; i++) {
    const player = await browser(i === 0 ? '先达到' : '同名')
    await send(player, { op: 'finish', roundId: await start(player), scores: { points: 30 } })
  }
  const data = (await read(a)).boards.points
  assert.equal(data.rankings.length, 20)
  assert.equal(data.totalPlayers, 22)
  assert.equal(data.myRank, 22)
  assert.equal(data.myScore, 1)
  assert.equal(data.rankings[0].nickname, '先达到')
  assert(data.rankings.every((r) => r.rank === 1 && !r.isMe))
  await a('profile', { nickname: '同名' })
  await send(a, { op: 'finish', roundId: await start(a), scores: { points: 31 } })
  const updated = (await read(a)).boards.points
  assert.equal(updated.myRank, 1)
  assert.equal(updated.rankings[1].rank, 2)
  assert.equal(updated.totalPlayers, 22)
})

test('糖果翻翻独立开榜，其他游戏的对局凭据无效', async (t) => {
  const { a, b, game, start, send } = await setup(t)
  const path = 'games/pairs/community'
  const board = await b<CommunitySnapshot>(path, { revision: 1, request: { op: 'read' } })
  assert.equal(board.boards.level.totalPlayers, 0)
  assert.deepEqual(board.totals, { clears: 0, players: 0, moves: 0 })
  const roundId = await start(a)
  await a(path, { revision: 1, request: { op: 'finish', roundId, scores: { level: 1 } } }, 409)
  await send(a, { op: 'finish', roundId, scores: { points: 77 } })
  assert.equal(
    (await b<CommunitySnapshot>(path, { revision: 1, request: { op: 'read' } })).boards.level.totalPlayers,
    0,
  )
  await b('games/' + game.id + '/community', { revision: 1, request: { op: 'read', game: 'pairs' } }, 400)
})

test('凭据绑定玩家和发局版本，结算原样并发重试一次入账，错误请求不消耗对局', async (t) => {
  const { a, b, read, start, send, path, publish } = await setup(t)
  const roundId = await start(a)
  const done = { op: 'finish', roundId, scores: { points: 55 }, stats: { rounds: 1 } }
  await send(b, done, 409)
  await send(a, { ...done, player: 'other' }, 400)
  await send(a, { ...done, scores: { points: 10001 } }, 400)
  await send(a, { ...done, scores: { time: 0 } }, 400)
  await send(a, { ...done, stats: { unknown: 1 } }, 400)
  await send(a, { ...done, stats: { rounds: 2 } }, 400)
  await send(a, { ...done, stats: { coins: 501 } }, 400)
  await send(a, { ...done, scores: { points: 1.5 } }, 400)
  assert.equal((await read(b)).boards.points.totalPlayers, 0)
  await Promise.all([send(a, done), send(a, done), send(a, done)])
  await send(a, { ...done, scores: { points: 99 } }, 409)
  assert.equal((await read(b)).totals.rounds, 1)
  const old = await start(a)
  await start(a)
  await send(a, { ...done, roundId: old }, 409)
  const beforeUpdate = await start(b)
  await publish(2)
  await send(b, { op: 'read' }, 409)
  await send(b, { ...done, roundId: beforeUpdate }, 409, 2)
  assert.equal((await read(b, 2)).boards.points.totalPlayers, 1)
  await a(path + 'unpublish', {})
  await send(a, { op: 'read' }, 404, 2)
})

test('同赛季可增加榜单，改榜需新赛季，不能借删除配置复用旧赛季', async (t) => {
  const { a, read, start, send, publish, path } = await setup(t)
  const roundId = await start(a)
  await send(a, { op: 'finish', roundId, scores: { points: 90 }, stats: { coins: 6 } })
  const expanded = { ...rules, boards: { ...rules.boards, level: { order: 'desc' } } }
  await publish(2, expanded)
  assert.equal((await read(a, 2)).boards.points.myScore, 90)
  const changed = { ...expanded, boards: { ...expanded.boards, points: { order: 'asc' } } }
  await publish(3, changed, 409)
  await a(path + 'save', {
    revision: 3,
    request: '撤下榜单',
    summary: '测试',
    mode: 'manual',
    files: { 'App.tsx': 'export default function App(){return null}' },
  })
  await a(path + 'publish', { revision: 4, name: '挑战', description: '' })
  await send(a, { op: 'read' }, 400, 4)
  await publish(5, changed, 409)
  await publish(6, { ...changed, season: 2 })
  const fresh = await read(a, 6)
  assert.equal(fresh.boards.points.myScore, null)
  assert.equal(fresh.totals.coins, 0)
  await publish(7, rules, 409)
  await publish(8, { ...rules, season: 3, minDurationMs: 60000 })
  await send(a, { op: 'finish', roundId: await start(a, 8), stats: { rounds: 1 } }, 400, 8)
  await publish(9, { boards: { bad: { order: 'asc', min: 9, max: 1 } } }, 400)
})
