import { randomUUID } from 'node:crypto'
import type { AgentCheck, AgentUsage, PausedTask, ProjectRef } from '../shared/model'
import { AgentTask } from './agent-context'
import { Pause, type Check } from './agent-tools'
import { config } from './model-config'
import { ClientError } from './storage'

type Checkpoint = { info: PausedTask; task: AgentTask; timer: NodeJS.Timeout }
type Pending = { id: string; complete: (diagnostic?: string) => void }

// Scoped to one API instance. The route has already verified project ownership.
export class AgentSessions {
  private paused = new Map<string, Checkpoint>()
  private pending = new Map<string, Pending>()

  discard(key: string) {
    const entry = this.paused.get(key)
    if (entry) clearTimeout(entry.timer)
    this.paused.delete(key)
  }
  view(key: string, p: ProjectRef) {
    const entry = this.paused.get(key)
    if (!entry) return
    if (entry.info.expires <= Date.now() || entry.task.base.revision !== p.revision) {
      this.discard(key)
      return
    }
    return entry.info
  }
  pause(key: string, task: AgentTask, reason: Pause, recentSteps: string[] = [], usage?: AgentUsage) {
    this.discard(key)
    const info: PausedTask = {
      skills: task.skills.map(({ id, revision, name }) => ({ id, revision, name })),
      id: randomUUID(),
      reason: reason.reason,
      message: reason.message,
      request: task.request,
      replies: [...task.replies],
      recentSteps,
      usage,
      plan: task.plan,
      expires: Date.now() + config.checkpointMs,
    }
    const timer = setTimeout(() => this.discard(key), config.checkpointMs)
    timer.unref()
    this.paused.set(key, { info, task, timer })
    return info
  }
  take(key: string, p: ProjectRef, id: string) {
    if (this.view(key, p)?.id !== id) throw new ClientError('草稿已过期或项目已变化，请刷新后重试。', 409)
    const entry = this.paused.get(key)!
    this.discard(key)
    return entry
  }
  report(key: string, id: string, error?: string) {
    const pending = this.pending.get(key)
    if (!pending || pending.id !== id) throw new ClientError('该检查已结束或不存在。', 409)
    pending.complete(error)
  }
  checker(key: string, send: (msg: AgentCheck) => Promise<void>): Check {
    return (kind, files, signal) =>
      new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const id = randomUUID()
        const release = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          if (this.pending.get(key)?.id === id) this.pending.delete(key)
        }
        const abort = () => {
          release()
          reject(signal.reason)
        }
        const fail = () => {
          release()
          reject(new Pause('stalled', '工作台预检没有返回结果，请检查连接后继续。'))
        }
        const timer = setTimeout(fail, config.checkMs)
        signal.addEventListener('abort', abort, { once: true })
        this.pending.set(key, {
          id,
          complete: (error) => {
            release()
            resolve(error)
          },
        })
        void send({ type: 'check', id, kind, files }).catch(fail)
      })
  }
}
