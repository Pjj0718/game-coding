import { tool, type TypedToolCall } from 'ai'
import { z } from 'zod'
import {
  filesSchema,
  pathSchema,
  title,
  workspaceSchema,
  type AgentCheck,
  type AgentUpdate,
  type Draft,
  type Files,
  type PausedTask,
} from '../shared/model'
import { AgentTask, prefixWithin, tokens } from './agent-context'
import { config } from './model-config'
import { ClientError } from './storage'

const offset = z.number().int().nonnegative().optional()
const noArgs = z.object({})
const write = z.object({ path: pathSchema, content: z.string().max(90000) })
const edit = z.object({ path: pathSchema, before: z.string().min(1), after: z.string() })
const finish = z.object({ title, summary: z.string().trim().min(1).max(1000) })
const changes = finish.extend({
  writes: z.array(write).max(30).optional(),
  edits: z.array(edit).max(40).optional(),
  deletes: z.array(pathSchema).max(15).optional(),
})
export const decisionTools = {
  analyze_project: tool({
    description: '读取当前项目的源码进行评估、解释或排查。本轮仅提供分析，不修改项目。',
    inputSchema: noArgs,
  }),
  start_execution: tool({
    description: '仅在用户明确要求实际创建、修改游戏或明确确认实施已有方案时开始开发。',
    inputSchema: noArgs,
  }),
}
export const selectionTools = {
  select_skills: tool({
    description: '只调用一次，ids 填入所有条件明确匹配的数字编号，未命中时传空数组。',
    inputSchema: z.object({ ids: z.array(z.number().int().positive()) }),
  }),
}

export const tools = {
  list_files: tool({ description: '列出当前草稿的所有文件及字符数。', inputSchema: noArgs }),
  read_file: tool({
    description: '读取文件。offset 是从 0 开始的 UTF-16 字符偏移，按 nextOffset 继续。',
    inputSchema: z.object({ path: pathSchema, offset, length: z.number().int().positive().optional() }),
  }),
  search_code: tool({
    description: '按字面量搜索源码，返回路径、位置和片段。offset 为跳过的匹配数。',
    inputSchema: z.object({ query: z.string().min(1).max(200), path: pathSchema.optional(), offset }),
  }),
  write_file: tool({ description: '在草稿中创建或覆盖完整文件。', inputSchema: write }),
  edit_file: tool({ description: '将草稿内唯一匹配的 before 原文替换为 after。', inputSchema: edit }),
  delete_file: tool({ description: '从草稿移除指定文件。', inputSchema: z.object({ path: pathSchema }) }),
  apply_changes: tool({
    description: '批量更新草稿，所有修改须同时有效。仍需 finish。',
    inputSchema: changes,
  }),
  update_plan: tool({
    description: '更新精简的执行计划，列出已完成和待做步骤。',
    inputSchema: z.object({ steps: z.array(z.string().trim().min(1).max(120)).min(1).max(10) }),
  }),
  run_build: tool({ description: '在工作台实际编译草稿，返回诊断。', inputSchema: noArgs }),
  run_preview: tool({ description: '在浏览器编译并启动只读沙箱，返回诊断。', inputSchema: noArgs }),
  ask_user: tool({
    description: '缺少必要信息时暂停，向用户提问。',
    inputSchema: z.object({ question: z.string().trim().min(1).max(500) }),
  }),
  finish: tool({
    description: '提交已完成的草稿。自动验证编译与启动，失败后根据诊断继续修改。',
    inputSchema: finish,
  }),
}
export const readTools = {
  list_files: tools.list_files,
  read_file: tools.read_file,
  search_code: tools.search_code,
}
export type Call = Exclude<TypedToolCall<typeof tools>, { dynamic: true }>
export type Check = (
  kind: AgentCheck['kind'],
  files: Files,
  signal: AbortSignal,
) => Promise<string | undefined>
export type Emit = (event: AgentUpdate) => Promise<void>
export class Pause extends Error {
  constructor(
    readonly reason: PausedTask['reason'],
    message: string,
  ) {
    super(message)
  }
}

function source(files: Files, path: string) {
  if (!Object.hasOwn(files, path)) throw new ClientError('文件不存在，请检查路径：' + path)
  return files[path]
}
function replace(files: Files, { path, before, after }: z.infer<typeof edit>) {
  const code = source(files, path)
  const i = code.indexOf(before)
  if (i < 0 || i !== code.lastIndexOf(before))
    throw new ClientError('请修正 ' + path + ' 的替换片段，须唯一匹配源码。')
  return code.slice(0, i) + after + code.slice(i + before.length)
}
export function applyChanges(base: Files, changeset: z.infer<typeof changes>): Draft {
  const next = { ...base }
  for (const { path, content } of changeset.writes ?? []) next[path] = content
  for (const item of changeset.edits ?? []) next[item.path] = replace(next, item)
  for (const path of changeset.deletes ?? []) {
    source(next, path)
    delete next[path]
  }
  if (JSON.stringify(base) === JSON.stringify(next)) throw new ClientError('没有文件变化。')
  return {
    title: changeset.title,
    summary: changeset.summary,
    files: filesSchema.parse(next),
    mode: 'model',
  }
}

function read(files: Files, path: string, start = 0, length?: number) {
  const text = source(files, path)
  if (start > text.length || /[\uDC00-\uDFFF]/.test(text.charAt(start)))
    throw new ClientError('起点超出文件或在字符中间，请按 nextOffset 读取。')
  const page = (content: string) => ({
    offset: start,
    content,
    nextOffset: start + content.length < text.length ? start + content.length : null,
  })
  let end = Math.min(start + (length ?? text.length), text.length)
  if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end++
  const slice = text.slice(start, end)
  const part = prefixWithin(slice, (s) => tokens(JSON.stringify(page(s))) <= config.toolResultTokens)
  return page(part)
}
const searchRadius = 72
const searchPage = 16
function search(files: Files, query: string, only?: string, skip = 0) {
  const matches: { path: string; offset: number; excerpt: string }[] = []
  let seen = 0
  for (const path of only ? [only] : Object.keys(files)) {
    const code = source(files, path)
    for (let index = code.indexOf(query); index !== -1; index = code.indexOf(query, index + query.length)) {
      if (seen++ < skip) continue
      const match = {
        path,
        offset: index,
        excerpt: code.slice(Math.max(index - searchRadius, 0), index + query.length + searchRadius),
      }
      if (
        matches.length === searchPage ||
        tokens(JSON.stringify({ query, matches: [...matches, match], nextOffset: seen })) >
          config.toolResultTokens
      )
        return { matches, nextOffset: skip + matches.length }
      matches.push(match)
    }
  }
  return { matches, nextOffset: null }
}

type Result = { changed?: boolean; checked?: boolean; draft?: Draft; failed?: boolean }
export async function execute(
  task: AgentTask,
  call: Call,
  emit: Emit,
  check: Check,
  signal: AbortSignal,
): Promise<Result> {
  if (task.phase !== 'execute' && !(task.phase === 'analysis' && Object.hasOwn(readTools, call.toolName)))
    throw new ClientError('当前阶段不允许使用这个工具。')
  const step = (text: string) => emit({ type: 'step', text })
  const files = task.files
  const note = (result: unknown, path?: string) => {
    task.observe(call.toolName, result, path)
    return {}
  }
  switch (call.toolName) {
    case 'list_files':
      await step('查看项目目录')
      return note(Object.entries(files).map(([path, s]) => ({ path, length: s.length })))
    case 'read_file': {
      const { path, offset, length } = call.input
      const result = read(files, path, offset, length)
      task.recordPage(path, result.nextOffset)
      await step('读取 ' + path + ' · ' + result.offset + '–' + (result.offset + result.content.length))
      return note(result, path)
    }
    case 'search_code': {
      const { query, path, offset } = call.input
      const result = search(files, query, path, offset)
      await step('搜索代码 · 本页 ' + result.matches.length + ' 处匹配')
      return note({ query, ...result }, path)
    }
    case 'update_plan':
      task.plan = call.input.steps
      await emit({ type: 'plan', steps: task.plan })
      await step('更新计划 · ' + task.plan.length + ' 步')
      return note('计划已更新')
    case 'ask_user':
      throw new Pause('ask', call.input.question)
    case 'write_file':
    case 'edit_file':
    case 'delete_file':
    case 'apply_changes': {
      let next = { ...files }
      if (call.toolName === 'apply_changes') next = applyChanges(files, call.input).files
      else if (call.toolName === 'delete_file') {
        source(files, call.input.path)
        delete next[call.input.path]
      } else
        next[call.input.path] =
          call.toolName === 'edit_file' ? replace(files, call.input) : call.input.content
      workspaceSchema.parse(next)
      const paths = [...new Set([...Object.keys(files), ...Object.keys(next)])].filter(
        (path) => files[path] !== next[path],
      )
      if (!paths.length) throw new ClientError('内容未改变，请检查草稿。')
      for (const path of paths) {
        const op = !Object.hasOwn(next, path) ? '移除' : Object.hasOwn(files, path) ? '修改' : '创建'
        if (Object.hasOwn(next, path)) files[path] = next[path]
        else delete files[path]
        task.changed(path)
        await step(op + ' ' + path)
      }
      note({ updated: paths })
      return { changed: true }
    }
    case 'run_build':
    case 'run_preview':
    case 'finish': {
      if (call.toolName === 'finish' && !Object.keys(task.changes()).length)
        throw new ClientError('草稿没有实际变更，请先修改。')
      const kind = call.toolName === 'run_build' ? 'build' : 'preview'
      filesSchema.parse(files)
      let checked = false
      if (task.check !== 'previewed' && !(kind === 'build' && task.check === 'built')) {
        await step(kind === 'build' ? '编译草稿' : '编译并在沙箱中检查页面启动')
        const error = await check(kind, { ...files }, signal)
        signal.throwIfAborted()
        if (error) {
          task.check = 'failed'
          task.diagnostic = error
          await step('检查未通过，分析错误并继续修复')
          note({ ok: false, kind })
          return { failed: true }
        }
        task.check = kind === 'build' ? 'built' : 'previewed'
        task.diagnostic = ''
        checked = true
        await step(kind === 'build' ? '编译通过' : '编译和预览通过')
      }
      if (call.toolName === 'finish')
        return { draft: { files: { ...files }, mode: 'model', ...call.input } }
      note({ ok: true, kind })
      return { checked }
    }
  }
}
