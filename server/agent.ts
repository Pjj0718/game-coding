import { readFileSync } from 'node:fs'
import { asSchema, streamText } from 'ai'
import { z } from 'zod'
import type { Draft, Generation, Project } from '../shared/model'
import { AgentTask, inputTokens } from './agent-context'
import { execute, Pause, tools, selectionTools, type Call, type Check, type Emit } from './agent-tools'
import { config } from './model-config'
import { ClientError } from './storage'
import { localChanges } from './templates'

export { config }
export { applyChanges } from './agent-tools'

const builder = readFileSync('server/prompts/builder.md', 'utf8')
const matcher = readFileSync('server/prompts/skill-matcher.md', 'utf8')
const schemas = await Promise.all(
  Object.entries({ ...selectionTools, ...tools }).map(async ([name, t]) => ({
    type: 'function',
    function: {
      name,
      description: t.description,
      parameters: await asSchema<unknown>(t.inputSchema).jsonSchema,
    },
  })),
)
// 卡住后先做一次小而具体的修改，改动或检查成功后恢复全部工具。
const firstFileTools = { write_file: tools.write_file, ask_user: tools.ask_user }
const { list_files: _list, update_plan: _plan, apply_changes: _batch, ...repairTools } = tools
const overhead = new Map<object, number>()
function fixedInput(system: string, available: object) {
  let count = overhead.get(available)
  if (count === undefined) {
    const enabled = schemas.filter((s) => Object.hasOwn(available, s.function.name))
    count = inputTokens(system, '', enabled)
    overhead.set(available, count)
  }
  return count
}
const progressChars = 280

// This check is inside the transport, after the SDK has serialized all tool schemas.
function guardedFetch(send: typeof fetch, signal: AbortSignal, expected: number): typeof fetch {
  return async (url, init) => {
    signal.throwIfAborted()
    const { messages, tools: sent } = JSON.parse(String(init?.body))
    const count = inputTokens(messages[0].content, messages[1].content, sent)
    if (messages.length !== 2 || count > config.maxInputTokens || count !== expected)
      throw new ClientError('请求与输入预算不匹配，已阻止发送。')
    return send(url, init)
  }
}

type Segment = {
  task?: AgentTask
  check?: Check
  budgetCny?: number
  taskMs?: number
}
class ProgressGuard {
  private seen = new Set<string>()
  private stalled = 0
  private previous = ''
  private repeats = 0
  private lastError = ''
  private sameError = 0

  async track(task: AgentTask, key: string, emit: Emit, progress = false, diagnostic = '') {
    if (progress) {
      this.seen.clear()
      this.stalled = 0
      this.repeats = 0
      task.strategy = ''
    } else {
      this.repeats = key === this.previous ? this.repeats + 1 : 1
      this.previous = key
      const novelRead = /^(list_files|search_code|read_file):/.test(key) && !this.seen.has(key)
      this.stalled = novelRead ? 0 : this.stalled + 1
      if (novelRead) this.seen.add(key)
    }
    if (diagnostic) {
      this.sameError = this.lastError === diagnostic ? this.sameError + 1 : 1
      this.lastError = diagnostic
    }
    const n = Math.max(this.stalled, this.repeats, diagnostic ? this.sameError : 0)
    if (n === config.stallThreshold || n >= config.stallThreshold * 2) {
      const empty = !Object.keys(task.files).length
      const cause =
        this.sameError >= config.stallThreshold && diagnostic
          ? '编译或预览反复遇到同一错误'
          : this.repeats >= config.stallThreshold
            ? repeatedAction(key)
            : '连续多次操作未能修改文件或通过新检查'
      task.strategy =
        cause +
        '。优先执行用户最新补充。' +
        (empty
          ? '目录为空，直接用 write_file 创建简短可运行的 App.tsx。先落实核心玩法，后续分文件小步扩展。'
          : '依据已有文件和最近诊断，换一种方案。每次只修改一处，避免重复列目录、更新计划或整批重写。')
      if (n >= config.stallThreshold * 2) {
        const next = empty
          ? '尚未写入文件，继续时将优先创建入口文件。'
          : '已保留草稿，继续时将优先处理当前代码。'
        throw new Pause('stalled', cause + '。' + next)
      }
      await emit({ type: 'step', text: '检测到重复操作，尝试调整方案' })
    }
  }
}

function repeatedAction(key: string) {
  switch (key.split(':', 1)[0]) {
    case 'list_files':
      return '模型反复查看同一份目录'
    case 'read_file':
      return '模型反复读取同一段代码'
    case 'search_code':
      return '模型反复执行相同的代码搜索'
    case 'update_plan':
      return '模型反复更新同一份计划'
    case 'length':
      return '模型多次达到单次输出上限，工具指令未完成'
    case 'invalid':
      return '模型连续返回无法执行的工具指令'
    case 'error':
      return '工具多次返回相同错误'
    default:
      return '模型重复同一操作，未取得新进展'
  }
}

export async function generate(
  p: Project,
  input: Generation,
  signal: AbortSignal,
  emit: Emit,
  transport?: typeof fetch,
  options: Segment = {},
): Promise<Draft> {
  const step = (text: string) => emit({ type: 'step', text })
  signal.throwIfAborted()
  if (!input.prompt.trim()) throw new ClientError('请填写需求')
  if (input.local || (!config.enabled && !transport)) {
    await step('读取本地模板与项目配置')
    return localChanges(p, input)
  }
  const task = options.task ?? new AgentTask(p, input.prompt)
  const check =
    options.check ??
    (async () => {
      throw new ClientError('缺少浏览器预检连接。')
    })
  const duration = options.taskMs ?? config.taskMs
  const until = Date.now() + duration
  const deadline = AbortSignal.timeout(duration)
  const active = AbortSignal.any([signal, deadline])
  const guard = new ProgressGuard()
  const budget = options.budgetCny ?? config.budgetCny
  let spent = 0
  const timeout = () => new Pause('time', '本段运行时间已到，草稿已保留。')
  await step(
    input.resume ? '继续执行上次的草稿' : '读取项目上下文与 ' + Object.keys(task.files).length + ' 个文件',
  )
  if (task.plan.length) await emit({ type: 'plan', steps: task.plan })
  for (const skill of task.skills)
    await step((input.resume ? '沿用 Skill · ' : '手动选用 Skill · ') + skill.name)
  try {
    while (true) {
      active.throwIfAborted()
      if (Date.now() >= until) throw timeout()
      const matching = task.canSelectSkills
      const system = matching ? matcher : builder
      const codingTools =
        input.resume && task.strategy
          ? Object.keys(task.files).length
            ? repairTools
            : firstFileTools
          : tools
      const fixedTokens = fixedInput(system, matching ? selectionTools : codingTools)
      const ctx = task.prepare(fixedTokens)
      if (ctx.compacted) await step('自动压缩上下文 · ' + ctx.before + ' → ' + ctx.count + ' tokens')
      const reserve = config.estimateCost(ctx.count, config.maxOutputTokens)
      if (budget !== undefined && spent + reserve > budget)
        throw new Pause('budget', '剩余费用预算不足以覆盖下一次请求，草稿已保留。')
      active.throwIfAborted()
      const request = {
        ...config.options(active, guardedFetch(transport ?? fetch, active, ctx.count)),
        system,
        prompt: ctx.prompt,
        onError: () => {
          /* normalize errors below, never log prompts or credentials */
        },
      }
      const result = matching
        ? streamText({ ...request, tools: selectionTools })
        : streamText({ ...request, tools: codingTools })
      const calls: Call[] = []
      let selection: number[] | undefined
      let size = 0,
        reported = 0,
        invalid = false,
        truncated = false,
        spentThisRound = reserve
      for await (const part of result.fullStream) {
        active.throwIfAborted()
        if (part.type === 'error' || part.type === 'abort') {
          if (part.type === 'error' && part.error instanceof ClientError) throw part.error
          const status =
            part.type === 'error' ? (part.error as { statusCode?: number })?.statusCode : undefined
          throw new ClientError(
            status
              ? '模型服务返回 ' + status + '，请检查配置、余额或限流。'
              : '模型连接中断或超时，请检查网络后重试。',
          )
        }
        if (part.type === 'tool-input-delta') size += part.delta.length
        if (part.type === 'text-delta') size += part.text.length
        if (size - reported > progressChars) {
          reported = size
          await emit({ type: 'progress', text: '正在生成 · ' + size + ' 字符' })
        }
        if (part.type === 'finish') {
          truncated = part.finishReason === 'length'
          const usage = part.totalUsage
          spentThisRound = config.estimateCost(
            usage.inputTokens ?? ctx.count,
            usage.outputTokens ?? config.maxOutputTokens,
          )
        }
        if (part.type === 'tool-call') {
          if (part.dynamic || part.invalid) invalid = true
          else if (part.toolName === 'select_skills') {
            if (!matching || selection !== undefined) invalid = true
            selection = part.input.ids
          } else calls.push(part)
        }
      }
      spent += spentThisRound
      if (matching) {
        // No additional model attempts for malformed selections, and no coding tools in this turn.
        const valid = !invalid && !calls.length && selection !== undefined
        try {
          const { added, skipped } = await task.selectSkills(valid ? (selection ?? []) : [])
          if (!valid) await step('无法识别匹配结果，已跳过本次自动选择')
          for (const name of added) await step('自动触发 Skill · ' + name)
          for (const name of skipped) await step('Skill 设置已变化，跳过 · ' + name)
        } catch (error) {
          if (!(error instanceof ClientError)) throw error
          await step(error.message)
        }
        continue
      }
      if (invalid || !calls.length) {
        task.observe(
          'feedback',
          truncated
            ? '刚才的输出达到长度上限。只写一个短文件或一次小修改，再继续下一步。'
            : invalid
              ? '工具参数无效，请检查名称、类型与 JSON 转义。长文件请分步修改。'
              : '请通过工具操作草稿。完成后使用 finish，缺少必要信息时使用 ask_user。',
        )
        await step(truncated ? '单次输出被截断，尝试拆分代码' : '校正工具调用格式')
        await guard.track(task, truncated ? 'length' : 'invalid', emit)
        continue
      }
      for (const call of calls) {
        active.throwIfAborted()
        try {
          const result = await execute(task, call, emit, check, active)
          if (result.draft) return result.draft
          await guard.track(
            task,
            call.toolName + ':' + JSON.stringify(call.input),
            emit,
            result.changed || result.checked,
            result.failed ? task.diagnostic : '',
          )
          if (result.failed) break
        } catch (err) {
          if (!(err instanceof ClientError || err instanceof z.ZodError)) throw err
          const message = err instanceof ClientError ? err.message : err.issues[0].message
          task.observe(call.toolName, { error: message })
          await step('工具反馈 · ' + message.slice(0, 200))
          await guard.track(task, 'error:' + message, emit)
          break
        }
      }
    }
  } catch (err) {
    signal.throwIfAborted()
    if (deadline.aborted) throw timeout()
    throw err
  }
}
