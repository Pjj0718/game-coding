import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { Project } from '../shared/model'
import { AgentTask } from '../server/agent-context'
import { Pause } from '../server/agent-tools'
import { generate, config } from '../server/agent'
import { openStorage, type Storage } from '../server/storage'

// A fixed scorecard. Only the request and the visitor's normal library enter the agent.
const ids = ['pixel-art', 'jump-feel', 'combo', 'levels', 'save-progress', 'game-audio'] as const
type Id = (typeof ids)[number]
const [pixel, jump, combo, levels, save, audio] = ids
type Scenario = {
  name: string
  prompt: string
  want: Id[]
  manual?: Id
  pick?: boolean
  omit?: Id
  rule?: [Id, string]
}
const rule: [Id, string] = [
  pixel,
  '仅当用户要求主题名为「薄荷汽水」时触发。其他主题即使要求像素风也不要触发。',
]
const cases: Scenario[] = [
  { name: '像素风', prompt: '把游戏里的小星星改成复古像素风，保持原有玩法。', want: [pixel] },
  {
    name: '跳跃容错',
    prompt: '小人刚离开台子边缘时，晚按一瞬间也应该蹦得起来。提前一点按，落地后也能接着蹦。',
    want: [jump],
  },
  { name: '连续命中', prompt: '连续点中星星时每颗的分值翻倍，最多八倍，点空就从头算。', want: [combo] },
  {
    name: '难度曲线',
    prompt: '设计三个由易到难的小关，先让玩家熟悉操作，再逐步缩短目标出现的时间。',
    want: [levels],
  },
  {
    name: '恢复记录',
    prompt: '我想让玩家关掉网页，明天再打开还能看到自己之前拿过的最高分。',
    want: [save],
  },
  { name: '声音反馈', prompt: '点中星星响一声清脆的叮，点空了响一声低沉的咚。', want: [audio] },
  { name: '双项联动', prompt: '点中星星有短音效，连续命中倍率越来越高，失误归零。', want: [audio, combo] },
  {
    name: '三项联动',
    prompt: '换成像素画风，做三个循序渐进的关卡，刷新网页后能从上次那一关继续玩。',
    want: [pixel, levels, save],
  },
  {
    name: '跨玩法组合',
    prompt: '主角改为像素风小兔，按住能跳高，轻点只能跳一点，落地时给一个短音效。',
    want: [pixel, jump, audio],
  },
  { name: '普通界面', prompt: '把重新开始按钮移到画面右下角，标题改成橙色。', want: [] },
  { name: '明确否定', prompt: '不要音效，不需要存档，也别加连击，只把背景颜色换成深蓝色。', want: [] },
  {
    name: '同词异义',
    prompt: '只把标题文案改成「像素跳跃大冒险」，其他画面、玩法和代码逻辑保持原样。',
    want: [],
  },
  {
    name: '只保留本局',
    prompt: '暂停时保留本局分数，继续时恢复。关闭网页或刷新后必须归零，不要持久化。',
    want: [],
  },
  { name: '有取有舍', prompt: '只需要保存最高分，重开页面还在。不要设计关卡、连击或音效。', want: [save] },
  { name: '手动未勾选', prompt: '点中星星响一声清脆的叮，点空了响一声低沉的咚。', manual: audio, want: [] },
  {
    name: '手动搭配自动',
    prompt: '点中星星有短音效，连续命中倍率越来越高，失误归零。',
    manual: audio,
    pick: true,
    want: [combo],
  },
  { name: '未入库', prompt: '把游戏里的小星星改成复古像素风，保持原有玩法。', omit: pixel, want: [] },
  {
    name: '自定义条件命中',
    prompt: '把这个小游戏的视觉主题换成「薄荷汽水」，玩法不变。',
    rule,
    want: [pixel],
  },
  { name: '自定义条件排除', prompt: '把游戏里的小星星改成复古像素风，保持原有玩法。', rule, want: [] },
  { name: '默认条件对照', prompt: '把这个小游戏的视觉主题换成「薄荷汽水」，玩法不变。', want: [] },
]

// A small, synthetic source fixture. No local projects, user records or game saves.
const source = `import { useState } from 'react'
export default function App() {
  const [score,setScore] = useState(0)
  const [paused,setPaused] = useState(false)
  const [pos,setPos] = useState(45)
  return <main style={{height:'100vh',background:'#172336',color:'white'}} onClick={()=>{if(!paused)setScore(n=>Math.max(0,n-1))}}>
    <h1>摘星星</h1><p>本局 {score} 分</p>
    <button onClick={e=>{e.stopPropagation();setPaused(!paused)}}>{paused?'继续':'暂停'}</button>
    <button onClick={e=>{e.stopPropagation();setScore(0);setPaused(false)}}>重新开始</button>
    <button style={{position:'absolute',left:pos+'%',top:'46%',fontSize:30,color:'#edc65c'}}
      onClick={e=>{e.stopPropagation();if(!paused){setScore(n=>n+1);setPos(5+80*Math.random())}}}>★</button>
  </main>
}`
const platformSource = `import { useState } from 'react'
export default function App() {
  const [x,setX] = useState(35)
  const [y,setY] = useState(0)
  function jump(){if(y===0){setY(90);setTimeout(()=>setY(0),400)}}
  return <main style={{height:'100vh',background:'#142137'}}>
    <div style={{position:'absolute',bottom:100,left:'15%',width:'65%',height:10,background:'green'}}/>
    <div style={{position:'absolute',bottom:110+y,left:x+'%',width:22,height:30,background:'white'}}/>
    <button onClick={()=>setX(x-5)}>左移</button><button onClick={jump}>跳跃</button><button onClick={()=>setX(x+5)}>右移</button>
  </main>
}`

// Price in yuan per million tokens, https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
const cachedPeakRate = 0.04
const maxDecisionRounds = 6
const ceiling = 0.9
const reserve = config.estimateCost(config.maxInputTokens, config.maxOutputTokens)
type Round = {
  phase: 'selection' | 'coding'
  model?: string
  input?: number
  output?: number
  hit?: number
  tools: string[]
  loaded: string[]
  upperCny: number
  status?: number
}
type Result = Scenario & {
  observed: string[]
  manualLoaded: string[]
  rounds: Round[]
  end: string
  first?: string[]
  firstMatch?: boolean
  match?: boolean
}
const results: Result[] = cases.map((c) => ({
  ...c,
  observed: [],
  manualLoaded: [],
  rounds: [],
  end: 'pending',
}))
// Only refund cache hits confirmed by the provider. In-flight calls retain the entire reserve.
const peakCny = (r: Round) => {
  if (!r.input || r.output === undefined || !Number.isSafeInteger(r.hit) || r.hit! < 0 || r.hit! > r.input)
    return r.upperCny
  return config.estimateCost(r.input - r.hit!, r.output) + (r.hit! * cachedPeakRate) / 1_000_000
}
const sum = () => results.flatMap((s) => s.rounds).reduce((cost, r) => cost + peakCny(r), 0)
function score(s: Result) {
  if (!s.rounds.length || s.rounds.some((r) => !r.input)) return
  if (s.end === 'limit' && s.rounds.length === maxDecisionRounds) s.end = 'window'
  // An interruption after all six metered responses cannot change the observed skill set.
  if (
    s.end === 'incomplete' &&
    s.rounds.length === maxDecisionRounds &&
    s.rounds[0].phase === 'selection' &&
    s.rounds
      .slice(1)
      .every(
        (r) => r.phase === 'coding' && r.loaded.join(',') === [...s.manualLoaded, ...s.observed].join(','),
      )
  )
    s.end = 'window-interrupted'
  const exact = (got: string[]) => got.length === s.want.length && s.want.every((id) => got.includes(id))
  s.first = (s.rounds[1]?.loaded ?? s.observed).filter((id) => !s.manualLoaded.includes(id))
  s.firstMatch = exact(s.first)
  if (['edit', 'ask', 'check', 'window', 'window-interrupted', 'stalled'].includes(s.end))
    s.match = exact(s.observed)
}
let stopped = false
const editTools = ['write_file', 'edit_file', 'delete_file', 'apply_changes']
const method = 'single-selection'
const report = () => ({
  method,
  started,
  model: config.id,
  limitCny: ceiling,
  peakCny: sum(),
  maxDecisionRounds,
  results,
})
let started = new Date().toISOString()
// Carry forward all billed calls. Only an isolated selection without any coding can be resumed.
if (process.argv[2]) {
  assert(/^skills-deepseek-[a-zA-Z0-9]{6}$/.test(process.argv[2]))
  const prior = JSON.parse(readFileSync('test-results/' + process.argv[2] + '/results.json', 'utf8'))
  assert.equal(prior.method, method)
  assert.equal(prior.model, config.id)
  assert.equal(prior.results.length, cases.length)
  started = prior.started
  for (const [i, c] of cases.entries()) {
    const item: Result = prior.results[i]
    for (const key of Object.keys(c) as (keyof Scenario)[]) assert.deepEqual(item[key], c[key])
    if (!item.rounds.length) continue
    assert(
      item.rounds.every(
        (r) =>
          r.input &&
          r.status === 200 &&
          r.output !== undefined &&
          r.upperCny === config.estimateCost(r.input, r.output),
      ),
    )
    results[i] = item
    score(item)
  }
}
const live = process.env.FORMA_LIVE_CHECK === 'yes'
const directory = live
  ? (mkdirSync('test-results', { recursive: true }), mkdtempSync('test-results/skills-deepseek-'))
  : ''
const persist = () => {
  if (live) writeFileSync(directory + '/results.json', JSON.stringify(report(), null, 2))
}

function account(round: Round, data: string) {
  for (const line of data.split('\n')) {
    if (!line.startsWith('data:')) continue
    const str = line.slice(5).trim()
    if (!str || str === '[DONE]') continue
    const event = JSON.parse(str)
    if (event.model) round.model = event.model
    for (const call of event.choices?.[0]?.delta?.tool_calls ?? []) {
      if (call.function?.name) round.tools.push(call.function.name)
    }
    const u = event.usage
    if (!u || !Number.isSafeInteger(u.prompt_tokens) || !Number.isSafeInteger(u.completion_tokens)) continue
    if (
      u.prompt_tokens <= 0 ||
      u.completion_tokens < 0 ||
      u.total_tokens !== u.prompt_tokens + u.completion_tokens
    )
      continue
    round.input = u.prompt_tokens
    round.output = u.completion_tokens
    round.hit = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0
    round.upperCny = config.estimateCost(u.prompt_tokens, u.completion_tokens)
  }
  if (!round.input || round.upperCny > reserve) stopped = true
  persist()
}

async function exercise(db: Storage, s: Result, index: number) {
  const player = (await db.games.player('test-' + index)).id
  const catalog = await db.skills.list(player, false)
  const refs = []
  for (const id of ids) {
    if (id === s.omit) continue
    const { revision, condition } = catalog.find((item) => item.id === id)!
    await db.skills.change(player, id, { action: 'add', revision })
    if (id === s.manual || id === s.rule?.[0])
      await db.skills.change(player, id, {
        action: 'configure',
        mode: id === s.manual ? 'manual' : 'auto',
        condition: id === s.rule?.[0] ? s.rule[1] : condition,
        revision,
      })
    if (s.pick && id === s.manual) refs.push({ id, revision })
  }
  const library = await db.skills.forTask(player, refs)
  const platform = index === 1 || index === 8
  const project: Project = {
    id: 'example',
    name: platform ? '云朵平台' : '摘星星',
    revision: 1,
    updated: '',
    aspectRatio: '9:16',
    files: { 'App.tsx': platform ? platformSource : source },
    versions: [],
    versionHistory: [],
    conversation: [],
  }
  const task = new AgentTask(project, s.prompt, library)
  // 此脚本单独评估执行阶段的 Skill 选择，沿用原有轮数及费用口径。
  task.phase = 'execute'
  s.manualLoaded = task.skills.filter((t) => t.mode === 'manual').map((t) => t.id)
  assert.deepEqual(
    s.manualLoaded,
    refs.map((t) => t.id),
  )
  assert(!library.automatic.some((t) => t.id === s.manual || t.id === s.omit))
  if (s.rounds.length) {
    assert.equal(s.rounds.length, 1)
    assert.equal(s.rounds[0].phase, 'selection')
    assert.deepEqual(s.rounds[0].tools, ['select_skills'])
    const selected = s.observed.map(
      (id) => library.automatic.findIndex((candidate) => candidate.id === id) + 1,
    )
    await task.selectSkills(selected)
    assert.deepEqual(
      task.skills.filter((t) => t.mode === 'auto').map((t) => t.id),
      s.observed,
    )
    s.end = 'pending'
  }
  if (!live) return

  const stop = new AbortController()
  const transport: typeof fetch = async (url, opts) => {
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions')
    const body = JSON.parse(String(opts?.body))
    assert.equal(body.model, config.id)
    assert.equal(body.max_tokens, config.maxOutputTokens)
    assert.equal(body.thinking?.type, config.thinking)
    assert.equal(body.reasoning_effort, config.reasoningEffort)
    assert(!('temperature' in body))
    assert(body.stream && body.stream_options.include_usage)
    const ctx = JSON.parse(body.messages[1].content)
    assert.equal(ctx.request, s.prompt)
    const toolsOffered = body.tools.map((t: { function: { name: string } }) => t.function.name)
    const matching = s.rounds.length === 0 && library.automatic.length > 0
    if (matching) {
      assert.deepEqual(toolsOffered, ['select_skills'])
      assert.deepEqual(
        ctx.availableSkills,
        library.automatic.map((item, i) => ({ id: i + 1, condition: item.condition })),
      )
      assert(!ctx.project && !ctx.skills)
    } else {
      assert(!toolsOffered.includes('select_skills') && !ctx.availableSkills)
      assert.deepEqual(
        ctx.skills ?? [],
        task.skills.map(({ name, mode, content }) => ({ name, mode, content })),
      )
    }
    // If another worker is holding a reserve, let it finish before refusing this call.
    while (
      !stopped &&
      s.rounds.length < maxDecisionRounds &&
      sum() + reserve > ceiling &&
      results.some((other) => other !== s && other.rounds.some((r) => !r.input))
    ) {
      await new Promise((r) => setTimeout(r, 100))
    }
    if (stopped || sum() + reserve > ceiling || s.rounds.length >= maxDecisionRounds) {
      s.end = 'limit'
      stop.abort()
      throw new Error('test limit')
    }
    const round: Round = {
      phase: matching ? 'selection' : 'coding',
      tools: [],
      loaded: matching ? [] : task.skills.map((t) => t.id),
      upperCny: reserve,
    }
    s.rounds.push(round)
    persist()
    const response = await fetch(url, { ...opts, redirect: 'error' })
    round.status = response.status
    if (!response.ok || !response.body) {
      stopped = true
      persist()
      throw Error('HTTP ' + response.status)
    }
    // Observe usage and tool names without changing the SSE bytes consumed by the real agent.
    let raw = ''
    const decoder = new TextDecoder()
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          raw += decoder.decode(chunk, { stream: true })
          controller.enqueue(chunk)
        },
        flush() {
          account(round, raw + decoder.decode())
        },
      }),
    )
    return new Response(stream, { headers: response.headers, status: response.status })
  }
  const end = new Error('decision recorded')
  try {
    await generate(
      project,
      { prompt: s.prompt, revision: 1, local: false, skills: refs },
      stop.signal,
      async (event) => {
        if (event.type !== 'step') return
        const tools = s.rounds.at(-1)?.tools ?? []
        if (
          Object.keys(task.changes()).length ||
          (!tools.includes('select_skills') &&
            tools.some((t) => editTools.includes(t)) &&
            event.text.startsWith('工具反馈'))
        ) {
          s.end = 'edit'
          throw end
        }
      },
      transport,
      {
        task,
        check: async () => {
          s.end = 'check'
          throw end
        },
      },
    )
  } catch (error) {
    if (error instanceof Pause && (error.reason === 'ask' || error.reason === 'stalled'))
      s.end = error.reason
    else if (error !== end && s.end !== 'limit') {
      stopped = true
      s.end = 'incomplete'
      console.log(
        'Stopped',
        error instanceof Pause ? error.reason : error instanceof Error ? error.name : 'error',
        s.rounds.at(-1)?.status ?? 'no status',
      )
    }
  }
  s.observed = task.skills.filter((t) => t.mode === 'auto').map((t) => t.id)
  score(s)
  persist()
  console.log(
    index + 1,
    s.name,
    s.match === undefined ? s.end : s.match ? 'OK' : 'MISS',
    s.observed.join(',') || '-',
    s.rounds.length,
    'rounds',
  )
}

if (live) {
  assert(config.enabled && config.id === 'deepseek-flash' && config.endpoint === 'https://api.deepseek.com')
  assert(config.inputRate >= 2 && config.outputRate >= 8 && config.maxRetries === 0)
  console.log('Running real model with peak CNY limit', ceiling, directory)
}
const db = await openStorage('', 'memory://')
try {
  // The shared reserve is allocated synchronously before each request. Stop on incomplete accounting.
  let next = 0
  async function worker() {
    while (!stopped && next < results.length) {
      const i = next++
      const current = results[i]
      if (
        !current.rounds.length ||
        (current.end === 'limit' && current.rounds.length === 1 && current.rounds[0].phase === 'selection')
      )
        await exercise(db, current, i)
    }
  }
  await Promise.all([worker(), worker()])
  if (live) {
    persist()
    const done = results.filter((s) => s.match !== undefined)
    console.log(
      'Completed',
      done.length,
      'first',
      done.filter((s) => s.firstMatch).length,
      'exact',
      done.filter((s) => s.match).length,
      'peak CNY',
      sum().toFixed(6),
    )
    if (done.length < results.length) process.exitCode = 1
  } else console.log('Validated', results.length, 'isolated libraries, no model calls.')
} finally {
  await db.close()
}
