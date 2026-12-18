import type { AgentCheck, AgentUpdate, Draft, EventData, Generation, PausedTask } from '../shared/model'
export const endpoint = (id: string) => '/api/projects/' + id
async function request(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      'x-forma': '1',
      accept: path.endsWith('/generate') ? 'text/event-stream' : 'application/json',
    },
    signal,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Error(data.error || '服务暂时不可用，请重试。')
  }
  return response
}
export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return (await request(path, body, signal)).json()
}

export async function stream(
  id: string,
  body: Generation,
  signal: AbortSignal,
  notify: (e: AgentUpdate) => void,
  verify: (check: AgentCheck) => Promise<void>,
) {
  const res = await request(endpoint(id) + '/generate', body, signal)
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let result: Draft | { paused: PausedTask } | undefined
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const msg = JSON.parse(line.slice(5)) as EventData
        if (msg.type === 'error') throw Error(msg.text)
        if (msg.type === 'result') result = msg.draft
        else if (msg.type === 'paused') result = { paused: msg.paused }
        else if (msg.type === 'check') {
          let error: string | undefined
          try {
            await verify(msg)
          } catch (e) {
            error = ((e instanceof Error && e.message) || '预检失败').slice(0, 2000)
          }
          signal.throwIfAborted()
          await request(endpoint(id) + '/check', { id: msg.id, error }, signal)
        } else notify(msg)
      }
    }
    if (!result) throw Error('连接已断开，请重新提交')
    return result
  } finally {
    await reader.cancel().catch(() => {})
  }
}
