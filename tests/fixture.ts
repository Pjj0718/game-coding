import type { tools, selectionTools } from '../server/agent-tools'
import { example } from '../server/templates'
export type ScriptCall = [keyof typeof tools | keyof typeof selectionTools, Record<string, unknown>]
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
