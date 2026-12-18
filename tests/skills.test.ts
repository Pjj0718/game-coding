import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { AgentTask } from '../server/agent-context'
import { AgentSessions } from '../server/agent-sessions'
import { Pause } from '../server/agent-tools'
import { config } from '../server/agent'
import { openStorage } from '../server/storage'
import { skillChange, skillRefs } from '../shared/skills'
import { finish, reply, write, generateAfterDecision as generate } from './fixture'

const project = {
  revision: 0,
  files: {},
  name: 'test',
  id: 'test',
  updated: '',
  versions: [],
  versionHistory: [],
  conversation: [],
  aspectRatio: '4:3' as const,
}
const pixel = { id: 'pixel-art', revision: 1 }
const jump = { id: 'jump-feel', revision: 1 }
const add = { action: 'add', revision: 1 } as const
const rule = { action: 'configure', mode: 'auto', condition: '画 8 位像素场景时', revision: 1 } as const

test('文字 Skill 广场与个人触发设置独立持久化，失效的引用和错误模式不可用', async (t) => {
  mkdirSync('test-results', { recursive: true })
  const dir = mkdtempSync('test-results/skill-store-') + '/data'
  let db = await openStorage('', dir)
  t.after(() => db.close())
  const a = (await db.games.player('a')).id
  const b = (await db.games.player('b')).id
  const list = await db.skills.list(a, false)
  assert.equal(list.length, 6)
  assert(!list.some((s) => 'content' in s || s.added))
  assert(!skillChange.safeParse({ ...rule, condition: '   ' }).success)
  assert(!skillChange.safeParse({ action: 'upload', content: 'x' }).success)
  assert(!skillRefs.safeParse([jump, jump]).success)
  await assert.rejects(db.skills.change(a, pixel.id, rule))
  await assert.rejects(db.skills.change(a, pixel.id, { ...add, revision: 7 }))
  await db.skills.change(a, pixel.id, add)
  await db.skills.change(a, pixel.id, rule)
  await db.skills.change(a, pixel.id, add)
  await db.skills.change(a, jump.id, add)
  await db.skills.change(a, jump.id, { ...rule, mode: 'manual' })
  await db.close()
  const pg = new PGlite(dir)
  try {
    const r = await pg.query(
      "SELECT indexname FROM pg_indexes WHERE indexname IN ('studio_skill_saved','studio_skills_public','studio_skills_author')",
    )
    assert.equal(r.rows.length, 3)
  } finally {
    await pg.close()
  }
  db = await openStorage('', dir)
  assert.equal((await db.skills.list(a, false)).length, 6)
  assert.equal((await db.skills.list(a, true)).length, 2)
  assert.equal((await db.skills.get(a, pixel.id)).condition, rule.condition)
  assert.deepEqual(await db.skills.list(b, true), [])
  assert.notEqual((await db.skills.get(b, pixel.id)).condition, rule.condition)
  await assert.rejects(db.skills.forTask(b, [jump]))
  await assert.rejects(db.skills.forTask(a, [pixel]))
  await assert.rejects(db.skills.forTask(a, [{ ...jump, revision: 2 }]))
  const lib = await db.skills.forTask(a, [])
  assert.deepEqual(lib.manual, [])
  assert.deepEqual(
    lib.automatic.map((s) => s.id),
    [pixel.id],
  )
  const task = new AgentTask(project, '做平台跳跃', lib)
  const invalid = new AgentTask(project, '测试越界编号', lib)
  await assert.rejects(invalid.selectSkills([1, 2]))
  assert.deepEqual(invalid.skills, [])
  assert(!invalid.canSelectSkills)
  await assert.rejects(invalid.selectSkills([1]))
  await db.skills.change(a, pixel.id, { ...rule, mode: 'manual' })
  assert.deepEqual((await task.selectSkills([1])).skipped, ['像素美术指南'])
  assert.deepEqual(task.skills, [])
  await db.skills.change(b, pixel.id, add)
  await db.skills.change(a, pixel.id, { action: 'remove' })
  assert.equal((await db.skills.list(b, true)).length, 1)
  await assert.rejects(db.skills.forTask(a, [pixel]))
  assert.equal((await db.skills.list(a, true)).length, 1)
})

test('模型按条件发现多个自动 Skill，正文仅匹配后读取，手动项只在本次生效，压缩与暂停保留已加载项', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const id = (await db.games.player('g')).id
  for (const key of [jump.id, pixel.id, 'levels', 'game-audio']) await db.skills.change(id, key, add)
  await db.skills.change(id, pixel.id, rule)
  await db.skills.change(id, 'levels', { ...rule, mode: 'manual' })
  const prompt = '8 位像素平台跳跃游戏'
  const lib = await db.skills.forTask(id, [{ id: 'levels', revision: 1 }])
  const task = new AgentTask(project, prompt, lib)
  const steps: string[] = []
  const requests: string[] = []
  await generate(
    project,
    { revision: 0, prompt, local: false },
    new AbortController().signal,
    async (e) => {
      if (e.type === 'step') steps.push(e.text)
    },
    async (_url, opts) => {
      const body = JSON.parse(String(opts?.body))
      assert.deepEqual(body.thinking, { type: 'enabled' })
      assert.equal(body.reasoning_effort, 'high')
      assert.equal(body.max_tokens, 60_000)
      assert(!('temperature' in body))
      requests.push(body.messages[1].content)
      const names = body.tools.map((t: { function: { name: string } }) => t.function.name)
      if (requests.length === 1) {
        assert.deepEqual(names, ['select_skills'])
        assert.equal(
          body.messages[0].content.trim(),
          readFileSync('server/prompts/skill-matcher.md', 'utf8').trim(),
        )
        return reply(['select_skills', { ids: [3, 2, 3] }])
      }
      assert(!names.includes('select_skills'))
      return reply(write, finish)
    },
    { task, check: async () => undefined },
  )
  assert.equal(requests.length, 2)
  const [first, second] = requests.map((s) => JSON.parse(s))
  assert.deepEqual(
    first.availableSkills.map((s: { id: number }) => s.id),
    [1, 2, 3],
  )
  assert.equal(first.availableSkills[2].condition, rule.condition)
  assert(!first.skills && !first.project)
  assert(!requests[0].includes('pixel-art'))
  assert(!second.availableSkills)
  assert.deepEqual(
    second.skills.map((s: { mode: string }) => s.mode),
    ['manual', 'auto', 'auto'],
  )
  assert(!requests[0].includes('平滑插值'))
  assert(requests[1].includes('平滑插值'))
  assert(!requests[1].includes('增益包络'))
  assert.equal(second.skills.length, 3)
  assert.deepEqual(second.changes, {})
  assert.equal(steps.filter((s) => s.includes('自动触发 Skill')).length, 2)
  assert(steps.some((s) => s.includes('手动选用 Skill')))
  await assert.rejects(task.selectSkills([1]))
  const sessions = new AgentSessions()
  const paused = sessions.pause('p', task, new Pause('ask', '需要补充'))
  assert.equal(paused.skills?.length, 3)
  const resumed = sessions.take('p', project, paused.id).task
  resumed.observe('feedback', 'x,'.repeat(3500))
  const compressed = resumed.prepare(config.compactAt - 1500)
  assert(compressed.compacted)
  assert.deepEqual(JSON.parse(compressed.prompt).skills, second.skills)
  assert(!resumed.canSelectSkills)
  resumed.answer('需要补充', '继续')
  assert(!resumed.canSelectSkills)
  resumed.answer('是否添加声音？', '加上拾取的声音')
  const extra = JSON.parse(resumed.prepare(0).prompt)
  assert.equal(extra.clarification.answer, '加上拾取的声音')
  assert.deepEqual(extra.availableSkills, [{ id: 1, condition: lib.automatic[0].condition }])
  await resumed.selectSkills([1])
  assert(!resumed.canSelectSkills)
  assert.deepEqual(
    resumed.skills.map((s) => s.id),
    ['levels', pixel.id, jump.id, 'game-audio'],
  )
  const next = new AgentTask(project, '改一下标题', await db.skills.forTask(id, []))
  assert(!JSON.parse(next.prepare(0).prompt).skills)
})

test('空选择和无效选择都会锁定，读文件、重新规划和模型越权追加都不会打开第二次匹配', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const id = (await db.games.player('none')).id
  await db.skills.change(id, pixel.id, add)
  const lib = await db.skills.forTask(id, [])
  for (const initial of [
    () => reply(['select_skills', { ids: [] }]),
    () => reply(['select_skills', { ids: [99] }]),
    () => reply(['select_skills', { ids: [1] }], ['select_skills', { ids: [1] }]),
    () => reply(['select_skills', { ids: 'bad' }]),
  ]) {
    const task = new AgentTask(project, '只改标题文案', lib)
    const stages: string[] = []
    await generate(
      project,
      { revision: 0, prompt: task.request, local: false },
      new AbortController().signal,
      async () => {},
      async (_url, options) => {
        const body = JSON.parse(String(options?.body))
        const ctx = JSON.parse(body.messages[1].content)
        const selection = body.tools.some(
          (t: { function: { name: string } }) => t.function.name === 'select_skills',
        )
        assert.equal(selection, !!ctx.availableSkills)
        assert(!ctx.skills)
        stages.push(selection ? 'select' : 'code')
        switch (stages.length) {
          case 1:
            return initial()
          case 2:
            return reply(['list_files', {}])
          case 3:
            return reply(['select_skills', { ids: [1] }])
          case 4:
            return reply(['update_plan', { steps: ['改标题'] }])
          default:
            return reply(write, finish)
        }
      },
      { task, check: async () => undefined },
    )
    assert.deepEqual(stages, ['select', 'code', 'code', 'code', 'code'])
    assert.deepEqual(task.skills, [])
    assert(!task.canSelectSkills)
  }
})

test('同一任务在暂停后沿用原选择，收到补充只匹配新库里尚未加载的项', async (t) => {
  const db = await openStorage('', 'memory://')
  t.after(() => db.close())
  const player = (await db.games.player('resume')).id
  for (const id of [pixel.id, jump.id]) await db.skills.change(player, id, add)
  const task = new AgentTask(project, '换成像素风', await db.skills.forTask(player, []))
  let round = 0
  const transport: typeof fetch = async (_url, opts) => {
    const body = JSON.parse(String(opts?.body))
    const ctx = JSON.parse(body.messages[1].content)
    switch (++round) {
      case 1:
        assert.equal(ctx.availableSkills.length, 2)
        return reply(['select_skills', { ids: [2] }])
      case 2:
        assert(!ctx.availableSkills)
        return reply(['ask_user', { question: '还需要调整什么？' }])
      case 3:
        assert(!ctx.availableSkills)
        assert.equal(ctx.skills.length, 1)
        return reply(['ask_user', { question: '需要什么反馈？' }])
      case 4:
        assert.equal(ctx.clarification.answer, '加上音效')
        assert.equal(ctx.availableSkills.length, 1)
        assert.match(ctx.availableSkills[0].condition, /音效/)
        return reply(['select_skills', { ids: [1] }])
      default:
        assert(!ctx.availableSkills)
        assert.equal(ctx.skills.length, 2)
        return reply(write, finish)
    }
  }
  const run = (prompt: string) =>
    generate(
      project,
      { revision: 0, prompt, local: false },
      new AbortController().signal,
      async () => {},
      transport,
      { task, check: async () => undefined },
    )
  await assert.rejects(run(task.request), Pause)
  await assert.rejects(run('继续'), Pause)
  await db.skills.change(player, jump.id, { action: 'remove' })
  await db.skills.change(player, 'game-audio', add)
  task.answer('需要什么反馈？', '加上音效', await db.skills.forTask(player, []))
  await run('加上音效')
  assert.equal(round, 5)
  assert.deepEqual(
    task.skills.map((skill) => skill.id),
    [pixel.id, 'game-audio'],
  )
})
