import type { tools, selectionTools, decisionTools } from '../server/agent-tools'
import { AgentTask } from '../server/agent-context'
import { generate } from '../server/agent'
import { example } from '../server/templates'
export type ScriptCall = [
  keyof typeof tools | keyof typeof selectionTools | keyof typeof decisionTools,
  Record<string, unknown>,
]

// 原有的执行循环测试只计量执行阶段的重试、工具和预算。入口分流由 API 测试覆盖。
export async function generateAfterDecision(
  ...[p, input, signal, emit, transport, options]: Parameters<typeof generate>
) {
  const task = options?.task ?? new AgentTask(p, input.prompt)
  task.phase = 'execute'
  const result = await generate(p, input, signal, emit, transport, { ...options, task })
  if (!('files' in result)) throw Error('预期得到代码草稿')
  return result
}
export function isDecision(init?: RequestInit) {
  return JSON.parse(String(init?.body)).tools?.some(
    (t: { function: { name: string } }) => t.function.name === 'start_execution',
  )
}
export const startExecution: ScriptCall = ['start_execution', {}]
export function textReply(...parts: string[]) {
  const chunks = [
    { delta: { reasoning_content: 'private thoughts' }, finish_reason: null },
    ...parts.map((content) => ({ delta: { content }, finish_reason: null })),
    { delta: {}, finish_reason: 'stop' },
  ]
  return new Response(
    chunks
      .map((chunk) => 'data: ' + JSON.stringify({ choices: [{ index: 0, ...chunk }] }) + '\n\n')
      .join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
export function reply(...calls: ScriptCall[]) {
  const tool_calls = calls.map(([name, args], index) => ({
    index,
    id: 'call' + index,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  }))
  const chunks = [
    { choices: [{ index: 0, delta: { tool_calls }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 3000, completion_tokens: 100, total_tokens: 3100 } },
  ]
  return new Response(
    chunks.map((x) => 'data: ' + JSON.stringify(x) + '\n\n').join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
export const finish: ScriptCall = ['finish', { title: '清单', summary: '添加了清单' }]
export const code = 'export default function App(){return <div>测试</div>}'
export const write: ScriptCall = ['write_file', { path: 'App.tsx', content: code }]

// Exercise the real generator, tools and preflight with local, deterministic model responses.
export const sampleModel: typeof fetch = async (_url, init) => {
  if (isDecision(init)) return reply(startExecution)
  const body = JSON.parse(String(init?.body))
  if (body.model !== 'deepseek-flash') throw Error('Unexpected model')
  const { request, changes } = JSON.parse(body.messages[1].content)
  if (Object.keys(changes).length) throw Error('Unexpected extra model call')
  if (request === '设置月度预算 3000 元') {
    return reply(
      ['edit_file', { path: 'App.tsx', before: 'const budget = 0', after: 'const budget = 3000' }],
      ['finish', { title: '青屿记账', summary: '调整月度预算' }],
    )
  }
  const kind = /翻牌/.test(request)
    ? 'pairs'
    : /小兔/.test(request)
      ? 'jump'
      : /深海/.test(request)
        ? 'tide'
        : null
  if (!kind) throw Error('Unexpected test prompt')
  const game = example(kind)
  const info = { title: game.name, summary: game.summary }
  const writes = Object.entries(game.files).map(([path, content]) => ({ path, content }))
  return reply(['apply_changes', { ...info, writes }], ['finish', info])
}
