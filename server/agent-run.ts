import type { SSEStreamingApi } from 'hono/streaming'
import { maxVersionActions, type ActiveTask, type AgentCheck, type EventData } from '../shared/model'

type Viewer = { write: (event: EventData) => void; finish: () => void }

// 一次生成只运行一次。刷新只替换 SSE 连接，不重新发需求，也不重置本段用量。
export class AgentRun {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  private viewers = new Set<Viewer>()
  private check?: AgentCheck
  private finished = false
  saving = false

  constructor(
    readonly projectId: string,
    readonly state: ActiveTask,
  ) {}

  get observed() {
    return this.viewers.size > 0
  }

  private detach(viewer: Viewer) {
    const primary = this.viewers.values().next().value === viewer
    if (!this.viewers.delete(viewer) || this.finished) return
    if (this.viewers.size) {
      if (primary && this.check) this.viewers.values().next().value?.write(this.check)
      return
    }
    // 有编号的任务由服务端执行并提交。仅旧协议依赖页面接收并保存草稿。
    if (!this.state.id) this.stop()
  }

  watch(stream: SSEStreamingApi, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      let pending = Promise.resolve()
      const viewer: Viewer = {
        write: (event) => {
          const data = JSON.stringify(event)
          pending = pending.then(() => stream.writeSSE({ data })).catch(leave)
        },
        finish: () => {
          void pending.finally(leave)
        },
      }
      const pulse = setInterval(() => void stream.write(': ping\n\n').catch(leave), 10_000)
      const run = this
      function leave() {
        clearInterval(pulse)
        signal.removeEventListener('abort', leave)
        run.detach(viewer)
        resolve()
      }
      this.viewers.add(viewer)
      stream.onAbort(leave)
      signal.addEventListener('abort', leave, { once: true })
      if (signal.aborted || stream.aborted) return leave()
      if (this.state.id) viewer.write({ type: 'snapshot', task: this.state })
      if (this.check && this.viewers.size === 1) viewer.write(this.check)
    })
  }

  async send(event: EventData) {
    if (event.type === 'check') {
      // 只分配给一个页面。它刷新时，用同一个检查编号交给接手页面。
      this.check = event
      this.viewers.values().next().value?.write(event)
      return
    }
    if (event.type === 'step') {
      this.state.actions.push(event.text)
      if (this.state.actions.length > maxVersionActions) this.state.actions.shift()
    }
    if (event.type === 'step' || event.type === 'progress') this.state.progress = event.text
    if (event.type === 'usage') this.state.usage = event
    if (event.type === 'phase') this.state.phase = event.phase
    for (const viewer of this.viewers) viewer.write(event)
  }

  checked(id: string) {
    if (this.check?.id === id) this.check = undefined
  }

  stop() {
    if (this.saving) return
    this.controller.abort()
  }

  finish() {
    this.finished = true
    for (const viewer of this.viewers) viewer.finish()
  }
}
