import {
  reply,
  finish,
  write,
  code,
  type ScriptCall,
  textReply,
  startExecution,
  generateAfterDecision as generate,
} from './fixture'
import { AgentTask, tokens, inputTokens } from '../server/agent-context'
import { Pause, tools } from '../server/agent-tools'
import { config, ModelConfig } from '../server/model-config'
import { readFileSync } from 'node:fs'
import type { AgentUpdate } from '../shared/model'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, generate as respond } from '../server/agent'
import { generateSchema, type Project } from '../shared/model'
import { readCommunity } from '../shared/community'
const p: Project = {
  revision: 0,
  files: {},
  name: 'demo',
  id: 'local',
  updated: '',
  versions: [],
  versionHistory: [],
  conversation: [],
  aspectRatio: '16:9',
}
test('requires a prompt, validates tool outputs, preserves unchanged files', () => {
  assert(!generateSchema.safeParse({ prompt: ' ', revision: 0 }).success)
  const base = { 'App.tsx': 'hello', 'other.ts': 'keep' }
  assert.throws(() =>
    applyChanges(base, {
      title: 'a',
      summary: 'b',
      edits: [{ path: 'App.tsx', before: 'notFound', after: 'after' }],
    }),
  )
  assert.equal(
    applyChanges(base, {
      title: 'a',
      summary: 'b',
      edits: [{ path: 'App.tsx', before: 'hello', after: 'changed' }],
    }).files['other.ts'],
    'keep',
  )
})
test('DeepSeek config, streaming tool, no credentials in prompts', async () => {
  let step = 0
  const meta = config.metadata()
  assert.equal(meta.thinking, 'enabled')
  assert.equal(meta.reasoningEffort, 'high')
  assert.equal(meta.maxOutputTokens, 60_000)
  assert(!('temperature' in meta))
  const events: AgentUpdate[] = []
  const transport: typeof fetch = async (url, options) => {
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions')
    const body = JSON.parse(String(options?.body))
    assert.equal(body.max_tokens, 60_000)
    assert.equal(body.model, 'deepseek-flash')
    assert(!('temperature' in body))
    assert.equal(body.stream, true)
    assert.deepEqual(body.thinking, { type: 'enabled' })
    assert.equal(body.reasoning_effort, 'high')
    assert.deepEqual(
      body.messages.map((m: { role: string }) => m.role),
      ['system', 'user'],
    )
    assert(!JSON.stringify(body).includes('fixture-only'))
    assert(!JSON.stringify(body).includes('DEEPSEEK_API_KEY'))
    assert.deepEqual(
      body.tools.map((t: { function: { name: string } }) => t.function.name),
      Object.keys(tools),
    )
    assert(inputTokens(body.messages[0].content, body.messages[1].content, body.tools) <= 100_000)
    const tool = step++ ? reply(finish) : reply(write)
    const chunk = {
      choices: [{ index: 0, delta: { reasoning_content: 'fixture-only' }, finish_reason: null }],
    }
    return new Response('data: ' + JSON.stringify(chunk) + '\n\n' + (await tool.text()), {
      headers: tool.headers,
    })
  }
  const r = await generate(
    p,
    { revision: 0, prompt: '清单', local: false },
    new AbortController().signal,
    async (e) => {
      events.push(e)
    },
    transport,
    {
      check: async (kind, files) => {
        assert.equal(kind, 'preview')
        assert.equal(files['App.tsx'], code)
        return undefined
      },
    },
  )
  assert.equal(r.title, '清单')
  assert(events.some((e) => e.type === 'progress' && e.text === '正在思考…'))
  assert(!JSON.stringify(events).includes('fixture-only'))
})

const input = { revision: 0, prompt: '添加列表', local: false }
const controller = () => new AbortController()
const noop = async () => {}
const ok = async () => undefined
const platform = readFileSync('server/prompts/platform.md', 'utf8').trim()
function assertPlatform(messages: { role: string; content: string }[]) {
  assert.deepEqual(
    messages.map((m) => m.role),
    ['system', 'user'],
  )
  assert.equal(messages[0].content.split(platform).length, 2, '系统消息应包含且仅包含一份平台说明')
  assert(!messages[1].content.includes(platform))
}

test('平台能力和真实数据规则随每轮系统指令发送，覆盖对话、只读分析和两种执行模式', async () => {
  assert.match(platform, /useRecords/)
  assert.match(platform, /按游戏和玩家隔离/)
  assert.match(platform, /禁止伪造业务数据/)
  assert.match(platform, /跨玩家排行榜/)
  for (const name of ['useLeaderboard', 'useStats', 'startRound', 'finishRound', 'submitScore']) {
    assert(platform.includes(name), '缺少 SDK 使用说明 ' + name)
  }
  assert.doesNotMatch(platform, /没有共享集合、跨玩家排行榜|唯一的持久化接口/)
  const example = platform.match(/\x60{3}json\s*([\s\S]*?)\x60{3}/)
  assert(example, '平台说明应包含可用的 platform.json 样例')
  const rules = readCommunity({ 'platform.json': example[1] })!
  assert.equal(rules.boards.best.order, 'desc')
  assert.equal(rules.stats.players.type, 'players')
  const project = {
    ...p,
    files: { 'App.tsx': code, 'ranking.ts': 'export const DEMO_ENTRIES = [{ score: 88 }]' },
  }
  const run = async (prompt: string, responses: Response[], continuous = false) => {
    const result = await respond(
      project,
      { ...input, prompt },
      controller().signal,
      noop,
      async (_, init) => {
        assertPlatform(JSON.parse(String(init?.body)).messages)
        return responses.shift() ?? assert.fail('不应额外请求模型')
      },
      { continuous, check: ok },
    )
    assert.equal(responses.length, 0)
    return result
  }
  const chat = await run('发布后游戏进度保存在哪里？', [textReply('由平台服务端按玩家保存。')])
  assert('kind' in chat && chat.kind === 'chat')
  const analysis = await run('你这个排行榜是假的吧？先检查成绩的来源。', [
    reply(['analyze_project', {}]),
    reply(['read_file', { path: 'ranking.ts' }]),
    textReply('榜单含有写死的成绩。'),
  ])
  assert('kind' in analysis && analysis.kind === 'analysis')
  for (const continuous of [false, true]) {
    const result = await run(
      '删掉模拟排行榜，没有成绩时显示空状态。',
      [
        reply(startExecution),
        reply(['delete_file', { path: 'ranking.ts' }]),
        reply(['finish', { title: '测试', summary: '移除模拟数据' }]),
      ],
      continuous,
    )
    assert('files' in result && !Object.hasOwn(result.files, 'ranking.ts'))
  }
})

test('首轮只提供决策工具，分析只读源码和查询结果，确认后结合前文才执行', async () => {
  const project: Project = {
    ...p,
    revision: 1,
    files: { 'App.tsx': code },
    conversation: [
      {
        kind: 'chat',
        id: 'discussion',
        revision: 1,
        request: '先聊聊节奏',
        answer: '前两关不计时。',
        replies: [],
        actions: [],
      },
    ],
  }
  const events: AgentUpdate[] = []
  let count = 0
  const prompt = '看看目前这款游戏哪里不好玩，先不要改。'
  const result = await respond(
    project,
    { ...input, revision: 1, prompt },
    controller().signal,
    async (e) => {
      events.push(e)
    },
    async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      const names = body.tools.map((tool: { function: { name: string } }) => tool.function.name)
      const ctx = JSON.parse(body.messages[1].content)
      assert.equal(ctx.history.at(-1).result, '前两关不计时。')
      assert.equal(body.reasoning_effort, 'high')
      assert.equal(ctx.request, prompt)
      if (++count === 1) {
        assert.deepEqual(names, ['analyze_project', 'start_execution'])
        assert(!ctx.project.files && !ctx.skills && !ctx.availableSkills)
        return reply(['analyze_project', {}])
      }
      assert.deepEqual(names, ['list_files', 'read_file', 'search_code'])
      assert.equal(ctx.project.files['App.tsx'], code)
      if (count === 2) return reply(['read_file', { path: 'App.tsx' }])
      assert.equal(ctx.observations.at(-1).result.content, code)
      return textReply('建议第三关加入限时挑战。')
    },
    {
      continuous: true,
      check: async () => {
        throw Error('只读分析不运行游戏')
      },
    },
  )
  assert.deepEqual(result, { kind: 'analysis', answer: '建议第三关加入限时挑战。' })
  assert.equal(count, 3)
  assert(!JSON.stringify(events).includes('private thoughts'))
  assert('answer' in result)
  project.conversation.push({
    ...result,
    request: prompt,
    id: 'analysis',
    revision: 1,
    actions: [],
    replies: [],
  })
  let verified = false
  const built = await respond(
    project,
    { ...input, revision: 1, prompt: '就按刚才的方案做' },
    controller().signal,
    noop,
    async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      const ctx = JSON.parse(body.messages[1].content)
      assert.deepEqual(
        ctx.history.map((h: { result: string }) => h.result),
        ['前两关不计时。', result.answer],
      )
      if (!ctx.project.files) return reply(startExecution)
      return reply(['edit_file', { path: 'App.tsx', before: '测试', after: '限时挑战' }], finish)
    },
    {
      check: async () => {
        verified = true
        return undefined
      },
    },
  )
  assert(verified && 'files' in built)
  assert.match(built.files['App.tsx'], /限时挑战/)
  assert.equal(project.files['App.tsx'], code)
})

test('对话超过四轮仍能承接上下文，压缩后保留最新的讨论且不泄漏项目源码或 Skill', async () => {
  const project: Project = {
    ...p,
    files: { 'App.tsx': 'sensitive-code' },
    conversation: Array.from({ length: 7 }, (_, i) => ({
      kind: 'chat' as const,
      request: '第' + i + '个问题',
      answer: '方案' + i,
      id: String(i),
      actions: [],
      replies: [],
      revision: 0,
    })),
  }
  const lib = {
    manual: [{ id: 'game', revision: 1, name: 'test', mode: 'manual' as const, content: 'manual secret' }],
    automatic: [{ id: 'auto', revision: 1, name: 'test2', condition: 'auto secret' }],
    load: async () => {
      throw Error('不应加载 Skill')
    },
  }
  for (const length of [7, 2]) {
    if (length === 2)
      project.conversation.unshift({
        kind: 'chat',
        request: '旧需求',
        answer: '123,'.repeat(45000),
        id: 'prior',
        actions: [],
        replies: [],
        revision: 0,
      })
    const task = new AgentTask(project, '我想先聊聊', lib)
    let sent = ''
    const answer = await respond(
      project,
      { ...input, prompt: task.request },
      controller().signal,
      noop,
      async (_url, init) => {
        sent = JSON.parse(String(init?.body)).messages[1].content
        return textReply('可以先讨论。')
      },
      { task },
    )
    assert('answer' in answer)
    const ctx = JSON.parse(sent)
    assert.equal(ctx.history.length, length)
    assert.equal(ctx.history.at(-1).result, '方案6')
    assert.doesNotMatch(sent, /sensitive-code|manual secret|auto secret/)
  }
  assert.equal(project.conversation.length, 8)
})

test('混合指令、越权工具、空响应、截断输出不能把提问或分析变成执行', async () => {
  for (const [index, responses] of [
    [reply(write)],
    [reply(startExecution, write)],
    [reply(startExecution, ['analyze_project', {}])],
    [textReply('   ')],
    [
      new Response((await textReply('一半').text()).replace('"stop"', '"length"'), {
        headers: { 'content-type': 'text/event-stream' },
      }),
    ],
    [reply(['analyze_project', {}]), reply(startExecution)],
    [reply(['analyze_project', {}]), reply(['read_file', { path: 'App.tsx' }], write)],
  ].entries()) {
    const task = new AgentTask(p, '只做分析')
    const updates: AgentUpdate[] = []
    await assert.rejects(
      respond(
        p,
        { ...input, prompt: task.request },
        controller().signal,
        async (e) => {
          updates.push(e)
        },
        async () => responses.shift()!,
        { task, continuous: true },
      ),
      /没有返回|未完整/,
      '越权或无效输入 ' + index,
    )
    assert.deepEqual(task.files, {})
    assert(!JSON.stringify(updates).includes('创建 App.tsx'))
  }
})

test('只读分析反复读取同一段时，最终只能返回文字', async () => {
  const project = { ...p, files: { 'App.tsx': code } }
  let calls = 0
  const result = await respond(
    project,
    { ...input, prompt: '分析游戏' },
    controller().signal,
    noop,
    async (_url, init) => {
      if (++calls > config.stallThreshold + 2) throw Error('分析不应无限重复读取')
      const body = JSON.parse(String(init?.body))
      assertPlatform(body.messages)
      if (calls === 1) return reply(['analyze_project', {}])
      if (!body.tools?.length) return textReply('现有证据不足，建议先增加玩法。')
      return reply(['read_file', { path: 'App.tsx' }])
    },
    { continuous: true },
  )
  assert.deepEqual(result, { kind: 'analysis', answer: '现有证据不足，建议先增加玩法。' })
})

test('input threshold is inclusive, hard ceiling is enforced, original code survives compression', () => {
  assert.equal(tokens('Hello world'), 2)
  assert.equal(tokens('123456'), 2)
  const make = () => new AgentTask({ ...p, files: { 'App.tsx': '123,'.repeat(5300) } }, input.prompt)
  const t = make()
  const baseline = t.prepare(0)
  assert.equal(t.prepare(79_999 - baseline.count).compacted, false)
  const result = t.prepare(80_000 - baseline.count)
  assert.equal(result.before, 80_000)
  assert(result.compacted)
  assert.equal(JSON.parse(result.prompt).request, input.prompt)
  assert.equal(JSON.parse(result.prompt).project.aspectRatio, '16:9')
  assert.deepEqual(JSON.parse(result.prompt).project.files, {})
  assert.equal(t.files['App.tsx'].length, 21200)
  assert.equal(t.prepare(0).compacted, false)
  assert.throws(() => make().prepare(100_000), /超过输入预算/)
  assert.equal(config.metadata().maxInputTokens, 100_000)
  assert.equal(config.metadata().compactAt, 80_000)
})

test('large source is paged, read back exactly and compressed repeatedly, all outgoing bodies fit', async () => {
  const app = 'export default function App(){return null}'
  const source = '/*中文🧩/let x=123; \n'.repeat(350) + '1,'.repeat(39000)
  const project = { ...p, files: { 'App.tsx': app, 'extra.ts': source } }
  const trace: AgentUpdate[] = []
  let merged = '',
    round = 0,
    maxCount = 0
  const transport: typeof fetch = async (_url, init) => {
    const { messages, tools } = JSON.parse(String(init?.body))
    const prompt = messages[1].content
    const count = inputTokens(messages[0].content, prompt, tools)
    maxCount = Math.max(maxCount, count)
    assert(count <= 100_000)
    const ctx = JSON.parse(prompt)
    assert.equal(ctx.request, input.prompt)
    assert(ctx.compacted)
    assertPlatform(messages)
    assert.equal(ctx.project.files['extra.ts'], undefined)
    if (round++ === 0)
      return reply(
        ['update_plan', { steps: ['检查数据', '设置标题'] }],
        ['read_file', { path: 'extra.ts' }],
      )
    assert.equal(ctx.plan[1], '设置标题')
    const last = ctx.observations.at(-1)
    assert(tokens(JSON.stringify(last.result)) <= 4000)
    if (last.tool === 'read_file') {
      assert.equal(last.result.offset, merged.length)
      merged += last.result.content
      if (last.result.nextOffset !== null)
        return reply(['read_file', { path: 'extra.ts', offset: last.result.nextOffset }])
      return reply(['search_code', { query: 'return null' }])
    }
    if (last.tool === 'search_code') {
      assert.equal(last.result.matches[0].path, 'App.tsx')
      return reply([
        'edit_file',
        { path: 'App.tsx', before: 'return null', after: 'return <div>列表</div>' },
      ])
    }
    assert.equal(ctx.changes['App.tsx'], '修改')
    assert.match(ctx.project.files['App.tsx'], /列表/)
    return reply(finish)
  }
  const result = await generate(
    project,
    input,
    controller().signal,
    async (e) => {
      trace.push(e)
    },
    transport,
    { check: ok },
  )
  assert(round > 6)
  assert(maxCount <= 100_000)
  assert.equal(merged, source)
  assert.equal(result.files['extra.ts'], source)
  assert.equal(project.files['App.tsx'], app)
  assert.match(result.files['App.tsx'], /列表/)
  assert(trace.filter((e) => e.type === 'step' && e.text.includes('自动压缩')).length >= 2)
})

test('106 model rounds with 100 different reads and edits, finish verifies only current files', async () => {
  const entry = code + '\n//' + '123,'.repeat(100)
  const sequence: ScriptCall[][] = [
    [
      ['write_file', { path: 'App.tsx', content: entry }],
      ['write_file', { path: 'discard.ts', content: 'remove me' }],
    ],
    [['list_files', {}]],
    [['delete_file', { path: 'discard.ts' }]],
    [['run_preview', {}]],
    ...Array.from({ length: 100 }, (_, i): ScriptCall[] => [
      ['read_file', { path: 'App.tsx', offset: i, length: 4 }],
    ]),
    [['edit_file', { path: 'App.tsx', before: '测试', after: '新项目' }]],
    [finish],
  ]
  const checked: string[] = []
  const result = await generate(
    p,
    input,
    controller().signal,
    noop,
    async () => reply(...sequence.shift()!),
    {
      budgetCny: Number.POSITIVE_INFINITY,
      check: async (kind, files) => {
        assert.equal(kind, 'preview')
        checked.push(files['App.tsx'])
        return undefined
      },
    },
  )
  assert.equal(sequence.length, 0)
  assert.equal(checked.length, 2)
  assert.equal(checked[1], result.files['App.tsx'])
  assert.match(checked[1], /新项目/)
  assert.deepEqual(Object.keys(result.files), ['App.tsx'])
})

test('stalls replan, then pause. An invalid path cannot change the project or pass finish', async () => {
  let calls = 0
  const trace: AgentUpdate[] = []
  const draft = new AgentTask(p, input.prompt)
  await assert.rejects(
    generate(
      p,
      input,
      controller().signal,
      async (e) => {
        trace.push(e)
      },
      async () => {
        calls++
        return reply(['write_file', { path: '../App.tsx', content: 'bad' }], finish)
      },
      { task: draft, check: ok },
    ),
    (e) => e instanceof Pause && e.reason === 'stalled',
  )
  assert.equal(calls, 6)
  assert(trace.some((e) => e.type === 'step' && e.text.includes('调整方案')))
  assert.deepEqual(draft.files, {})
})

test('压缩上下文保留完整的对话记录，模型能读取最近一次补充', () => {
  const task = new AgentTask(p, input.prompt)
  const updates = Array.from({ length: 48 }, (_, i) => ({
    question: '',
    answer: String(i) + '修改'.repeat(1800),
  }))
  for (const { question, answer } of updates) task.answer(question, answer)
  const ctx = task.prepare(3000)
  assert(ctx.compacted)
  assert(JSON.parse(ctx.prompt).clarifications.length < updates.length)
  assert.deepEqual(JSON.parse(ctx.prompt).clarifications.at(-1), updates.at(-1))
  assert.deepEqual(task.replies, updates)
})

test('输出被截断时明确提示拆分，不把模型未写完的内容当成成功', async () => {
  const task = new AgentTask(p, input.prompt)
  let attempts = 0
  await assert.rejects(
    generate(
      p,
      input,
      controller().signal,
      noop,
      async () => {
        attempts++
        const sample = await reply().text()
        return new Response(sample.replace('"finish_reason":"tool_calls"', '"finish_reason":"length"'), {
          headers: { 'content-type': 'text/event-stream' },
        })
      },
      { task, check: ok },
    ),
    (e) => e instanceof Pause && e.reason === 'stalled' && e.message.includes('输出上限'),
  )
  assert.equal(attempts, config.stallThreshold * 2)
  assert.deepEqual(task.files, {})
})

test('服务端显式开启后本地与公网执行规则相同，关闭时恢复默认限制，访客无法覆盖', () => {
  const names = ['FORMA_CONTINUOUS', 'HOST', 'FORMA_TASK_BUDGET_CNY']
  const previous = names.map((name) => process.env[name])
  try {
    process.env.FORMA_CONTINUOUS = '1'
    process.env.FORMA_TASK_BUDGET_CNY = '1'
    process.env.HOST = '127.0.0.1'
    const local = new ModelConfig()
    assert.equal(local.continuous, true)
    assert.equal(local.budgetCny, undefined)
    assert.equal(local.taskMs, undefined)
    for (const host of ['0.0.0.0', '::', '192.168.1.1']) {
      process.env.HOST = host
      const hosted = new ModelConfig()
      assert.deepEqual(hosted.metadata(), local.metadata())
    }
    process.env.HOST = '0.0.0.0'
    delete process.env.FORMA_CONTINUOUS
    const standard = new ModelConfig()
    assert.equal(standard.continuous, false)
    assert.equal(standard.budgetCny, 1)
    assert.equal(standard.taskMs, 15 * 60_000)
    assert.equal('continuous' in generateSchema.parse({ ...input, continuous: true }), false)
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name]
      else process.env[name] = previous[i]
    })
  }
})

test('连续运行超过原预算、截止时间和重复阈值后仍能修复、预检并完成', async () => {
  let round = 0
  const events: AgentUpdate[] = []
  const result = await generate(
    p,
    input,
    controller().signal,
    async (e) => {
      events.push(e)
    },
    async (_url, init) => {
      round++
      const sent = JSON.parse(String(init?.body))
      assert.equal(sent.max_tokens, 60_000)
      const names = sent.tools.map((t: { function: { name: string } }) => t.function.name)
      if (round > 3 && round <= 11) assert.deepEqual(names, ['write_file', 'ask_user'])
      else if (round <= 3) assert.deepEqual(names, ['update_plan', 'write_file', 'ask_user'])
      else assert(names.includes('finish') && names.includes('run_preview'))
      if (round === 12) return reply(finish)
      if (round === 11) return reply(write)
      assert(round < 11)
      const sample = await reply(['write_file', { path: 'App.tsx' }]).text()
      return new Response(
        sample
          .replace('"prompt_tokens":3000', '"prompt_tokens":20000')
          .replace('"completion_tokens":100', '"completion_tokens":60000')
          .replace('"total_tokens":3100', '"total_tokens":80000'),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
    { continuous: true, budgetCny: 1, taskMs: 0, check: ok },
  )
  assert.equal(result.files['App.tsx'], code)
  assert.equal(round, 12)
  assert(events.some((e) => e.type === 'step' && e.text.includes('自动转为创建入口文件')))
  const usage = events.filter((e) => e.type === 'usage')
  assert.equal(usage.length, 12)
  assert.equal(usage[11].rounds, 12)
  assert(!('estimatedCny' in usage[9]))
})

test('连续读取同一片段会合并上下文并切到修改工具，不限制正常的后续修改', async () => {
  const project = { ...p, files: { 'App.tsx': code } }
  let rounds = 0
  const result = await generate(
    project,
    input,
    controller().signal,
    noop,
    async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      const ctx = JSON.parse(body.messages[1].content)
      const names = body.tools.map((t: { function: { name: string } }) => t.function.name)
      const reads = ctx.observations.filter((o: { tool: string }) => o.tool === 'read_file')
      assert(reads.length <= 1)
      if (++rounds <= config.stallThreshold) return reply(['read_file', { path: 'App.tsx' }])
      if (rounds === config.stallThreshold + 1) {
        assert(!names.includes('read_file'))
        assert(!names.includes('search_code'))
        assert(names.includes('ask_user') && names.includes('edit_file'))
        return reply(['edit_file', { path: 'App.tsx', before: '测试', after: '完成' }])
      }
      assert(names.includes('read_file'))
      return reply(finish)
    },
    { continuous: true, check: ok },
  )
  assert.match(result.files['App.tsx'], /完成/)
  assert.equal(rounds, config.stallThreshold + 2)
})

test('连续运行在预览通过后停止反复读文件，继续修改会重新预检', async () => {
  const timeline: ScriptCall[] = [
    ['update_plan', { steps: ['完成主要玩法', '增加技能'] }],
    write,
    ['run_build', {}],
    ['run_preview', {}],
    ['edit_file', { path: 'App.tsx', before: '测试', after: '技能' }],
    finish,
  ]
  const checks: string[] = []
  const r = await generate(
    p,
    input,
    controller().signal,
    noop,
    async (_url, init) => {
      const sent = JSON.parse(String(init?.body))
      const state = JSON.parse(sent.messages[1].content)
      const names = sent.tools.map((t: { function: { name: string } }) => t.function.name)
      const next = timeline.shift()!
      assert(names.includes(next[0]))
      if (state.check === 'built' || state.check === 'previewed') {
        assert(
          !names.includes('list_files') && !names.includes('read_file') && !names.includes('run_build'),
        )
        assert.equal(names.includes('run_preview'), state.check === 'built')
        assert(names.includes('finish'))
      }
      if (next === finish) assert(names.includes('read_file') && state.check === 'unchecked')
      return reply(next)
    },
    {
      continuous: true,
      check: async (kind, files) => {
        checks.push(kind + ':' + (files['App.tsx'].includes('技能') ? 'new' : 'original'))
        return undefined
      },
    },
  )
  assert.match(r.files['App.tsx'], /技能/)
  assert.deepEqual(checks, ['build:original', 'preview:original', 'preview:new'])
})

test('连续运行仍允许手动停止和模型主动提问', async () => {
  const stop = controller()
  let calls = 0
  await assert.rejects(
    generate(
      p,
      input,
      stop.signal,
      async (e) => {
        if (e.type === 'usage' && e.rounds === 8) stop.abort()
      },
      async () => {
        calls++
        return reply()
      },
      { continuous: true },
    ),
    { name: 'AbortError' },
  )
  assert.equal(calls, 8)
  await assert.rejects(
    generate(
      p,
      input,
      controller().signal,
      noop,
      async () => reply(['ask_user', { question: '需要几关？' }]),
      { continuous: true },
    ),
    (e) => e instanceof Pause && e.reason === 'ask',
  )
})

test('time, cancellation and configurable CNY budget stop before the next request', async () => {
  let calls = 0
  const transport: typeof fetch = async () => {
    calls++
    return reply(write)
  }
  await assert.rejects(
    generate(p, input, controller().signal, noop, transport, { budgetCny: 0.001 }),
    (e) => e instanceof Pause && e.reason === 'budget',
  )
  await assert.rejects(
    generate(p, input, controller().signal, noop, transport, { taskMs: 0 }),
    (e) => e instanceof Pause && e.reason === 'time',
  )
  assert.equal(calls, 0)
  const abort = controller()
  await assert.rejects(
    generate(
      p,
      input,
      abort.signal,
      async (e) => {
        if (e.type === 'step' && e.text.includes('创建')) abort.abort()
      },
      transport,
    ),
    { name: 'AbortError' },
  )
  assert.equal(calls, 1)
})
