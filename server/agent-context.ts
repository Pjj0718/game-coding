import { Tokenizer } from '@huggingface/tokenizers'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { AgentDraft, AgentPhase, Files, Project, TaskReply } from '../shared/model'
import type { SkillCandidate, SkillInstruction } from '../shared/skills'
import { config } from './model-config'
import { ClientError } from './storage'

let tokenizer: Tokenizer | undefined
export function tokens(text: string) {
  tokenizer ??= new Tokenizer(
    JSON.parse(gunzipSync(readFileSync('server/tokenizer/flash.json.gz')).toString('utf8')),
    {},
  )
  return tokenizer.tokenize(text, { add_special_tokens: false }).length
}

// Count decoded message contents, not JSON escape sequences added by HTTP transport.
export function inputTokens(system: string, prompt: string, tools: unknown) {
  return tokens(system) + tokens(prompt) + tokens(JSON.stringify(tools)) + config.templateReserve
}

export function prefixWithin(text: string, fits: (part: string) => boolean) {
  if (fits(text)) return text
  let low = 0,
    high = text.length
  while (low + 1 < high) {
    const mid = Math.floor((high + low) / 2)
    if (fits(text.slice(0, mid))) low = mid
    else high = mid
  }
  if (low && /[\uD800-\uDBFF]/.test(text[low - 1])) low--
  return text.slice(0, low)
}

type Observation = { tool: string; result: unknown; path?: string }
type CheckState = AgentDraft['check']
type HistoryTurn = {
  kind: 'chat' | 'analysis' | 'version' | 'stopped'
  request: string
  clarifications?: TaskReply[]
  result: string
}
const diagnosticLimit = 1800
const fileExcerpt = 360
const recentSummaries = 2

type SkillLibrary = {
  manual: SkillInstruction[]
  automatic: SkillCandidate[]
  load: (candidate: SkillCandidate) => Promise<SkillInstruction>
}

export class AgentTask {
  phase: AgentPhase = 'decide'
  readonly skills: SkillInstruction[]
  private candidates: SkillCandidate[]
  readonly files: Files
  private inline: Files
  private history: HistoryTurn[] = []
  private observations: Observation[] = []
  private excerpts: Files = {}
  private nextOffsets: Record<string, number> = {}
  private compacted = false
  // 上下文压缩只裁剪发给模型的副本，保留用户实际发送过的全部补充。
  readonly replies: TaskReply[] = []
  private answers: TaskReply[] = []
  plan: string[] = []
  check: CheckState = 'unchecked'
  diagnostic = ''
  strategy = ''
  constructor(
    readonly base: Project,
    readonly request: string,
    private library?: SkillLibrary,
  ) {
    this.skills = [...(library?.manual ?? [])]
    this.candidates = library?.automatic ?? []
    const work = base.agentDraft
    this.files = { ...(work?.files ?? base.files) }
    this.inline = { ...this.files }
    // 保留检查证据，但跨任务不能沿用检查通过凭证。提交前必须重新预检。
    if (work) {
      this.plan = [...work.plan]
      this.diagnostic = work.diagnostic
    }
    // 按项目对话的时间顺序取最近几轮，历史预览和旧版本的父子关系不参与筛选。
    const versions = new Map(base.versions.map((v) => [v.revision, v]))
    const stopped = new Map(base.stopped?.map((s) => [s.id, s]))
    // 旧版只有停止记录，没有对应的工作草稿，不能把它当成当前未完成的需求。
    let followingDraft = false
    for (const entry of base.conversation) {
      if (entry.kind === 'stopped') {
        if (work && entry.id === work.firstRunId) followingDraft = true
        const item = stopped.get(entry.id)
        if (followingDraft && item?.revision === base.revision)
          this.history.push({
            kind: 'stopped',
            request: item.request,
            clarifications: item.replies.length ? item.replies : undefined,
            result: '任务已停止，未提交版本。实际进度以当前工作区为准。',
          })
        continue
      }
      const turn = entry.kind === 'version' ? versions.get(entry.revision) : entry
      if (!turn || ('mode' in turn && turn.mode === 'restore')) continue
      this.history.push({
        kind: entry.kind,
        request: turn.request,
        clarifications: turn.replies?.length ? turn.replies : undefined,
        result: 'answer' in turn ? turn.answer : turn.summary,
      })
    }
  }
  checkpoint(id: string): AgentDraft {
    return {
      id,
      firstRunId: this.base.agentDraft?.firstRunId ?? id,
      revision: this.base.revision,
      goal: this.base.agentDraft?.goal ?? this.request,
      files: { ...this.files },
      changes: this.changes(),
      plan: [...this.plan],
      check: this.check,
      diagnostic: this.diagnostic,
    }
  }
  get canSelectSkills() {
    return this.phase !== 'analysis' && this.candidates.length > 0
  }
  // Consume this message's entire selection before any asynchronous load. Even [] closes it.
  async selectSkills(ids: number[]) {
    const library = this.library
    if (!library || !this.canSelectSkills) throw new ClientError('本次需求的 Skill 选择已结束。')
    const candidates = this.candidates
    this.candidates = []
    if (ids.some((id) => !Number.isSafeInteger(id) || id < 1 || id > candidates.length))
      throw new ClientError('匹配结果包含无效编号，已跳过本次自动选择。')
    const added: string[] = []
    const skipped: string[] = []
    for (const id of new Set(ids)) {
      const candidate = candidates[id - 1]
      try {
        const skill = await library.load(candidate)
        this.skills.push(skill)
        added.push(skill.name)
      } catch (error) {
        if (!(error instanceof ClientError && error.status === 409)) throw error
        skipped.push(candidate.name)
      }
    }
    return { added, skipped }
  }
  changes() {
    const changes: Record<string, string> = {}
    for (const path of new Set([...Object.keys(this.base.files), ...Object.keys(this.files)])) {
      if (this.base.files[path] !== this.files[path])
        changes[path] = !Object.hasOwn(this.files, path)
          ? '删除'
          : Object.hasOwn(this.base.files, path)
            ? '修改'
            : '新增'
    }
    return changes
  }
  changed(path: string) {
    // Do not show stale source after a write. Search results can refer to any file.
    delete this.inline[path]
    delete this.excerpts[path]
    delete this.nextOffsets[path]
    const latest = this.files[path]
    if (latest !== undefined) {
      if (tokens(latest) <= config.toolResultTokens) this.inline[path] = latest
      else this.excerpts[path] = latest.slice(0, fileExcerpt)
    }
    this.observations = this.observations.filter((o) => o.path !== path && o.tool !== 'search_code')
    this.check = 'unchecked'
    this.diagnostic = ''
  }
  answer(question: string, answer: string, library = this.library) {
    const turn = { question, answer }
    this.replies.push(turn)
    this.answers.push(turn)
    if (!answer.trim() || answer.trim() === '继续') return
    this.library = library
    const loaded = new Set(this.skills.map((skill) => skill.id))
    this.candidates = library?.automatic.filter((skill) => !loaded.has(skill.id)) ?? []
  }
  recordPage(path: string, next: number | null) {
    if (next === null) delete this.nextOffsets[path]
    else this.nextOffsets[path] = next
  }
  observe(tool: string, result: unknown, path?: string) {
    const raw = JSON.stringify(result)
    if (tokens(raw) > config.toolResultTokens)
      result = {
        truncated: true,
        excerpt: prefixWithin(
          raw,
          (text) => tokens(JSON.stringify({ truncated: true, excerpt: text })) <= config.toolResultTokens,
        ),
      }
    // 同一份读取或搜索结果只保留最近一次，避免每轮重复发送相同的源码。
    if (tool === 'read_file' || tool === 'search_code' || tool === 'list_files') {
      const value = JSON.stringify(result)
      const index = this.observations.findIndex(
        (o) => o.tool === tool && o.path === path && JSON.stringify(o.result) === value,
      )
      if (index >= 0) this.observations.splice(index, 1)
    }
    this.observations.push({ tool, result, path })
  }
  private render(deciding: boolean) {
    const prior = this.base.agentDraft
    // 只给分流轮次提供需求和进度概况，不在这里泄露源码、工具结果或完整的操作记录。
    const work = prior && {
      goal: prior.goal,
      previousCheck: prior.check,
      changedFiles: Object.keys(prior.changes).length,
    }
    if (deciding)
      return JSON.stringify({
        request: this.request,
        work,
        clarifications: this.answers,
        project: {
          name: this.base.name,
          aspectRatio: this.base.aspectRatio,
          fileCount: Object.keys(this.files).length,
        },
        history: this.history,
      })
    return JSON.stringify({
      request: this.request,
      work,
      clarifications: this.answers,
      skills:
        this.phase !== 'analysis' && this.skills.length
          ? this.skills.map(({ name, content, mode }) => ({ name, content, mode }))
          : undefined,
      project: {
        name: this.base.name,
        aspectRatio: this.base.aspectRatio,
        paths: Object.keys(this.files),
        files: this.inline,
        excerpts: this.excerpts,
        nextOffsets: this.nextOffsets,
      },
      history: this.history,
      plan: this.plan,
      changes: this.changes(),
      check: this.check,
      diagnostic: this.diagnostic.slice(0, diagnosticLimit),
      strategy: this.strategy,
      compacted: this.compacted,
      observations: this.observations,
    })
  }

  prepare(fixedTokens: number, deciding = false) {
    if (!deciding && this.canSelectSkills) {
      // Only the trigger text defines eligibility. Keep source, skill names and stable ids out.
      const prompt = JSON.stringify({
        request: this.request,
        clarification: this.answers.at(-1),
        availableSkills: this.candidates.map(({ condition }, index) => ({ id: index + 1, condition })),
      })
      const count = fixedTokens + tokens(prompt)
      if (count > config.maxInputTokens) throw new ClientError('需求和 Skill 触发条件过长，请精简后重试。')
      return { prompt, count, before: count, compacted: false }
    }
    let prompt = this.render(deciding)
    const before = fixedTokens + tokens(prompt)
    if (before < config.compactAt) return { prompt, count: before, before, compacted: false }

    // Keep structured facts, the latest result and original sources separately.
    // Remove obsolete copies permanently so the next turn does not re-expand.
    this.compacted = true
    if (!deciding) {
      this.inline = {}
      this.excerpts = {}
    }
    this.history = this.history.slice(-recentSummaries)
    const previous = this.observations
    this.observations = previous.slice(-1)
    const size = () => fixedTokens + tokens(this.render(deciding))
    while (this.history.length > 1 && size() > config.compactTarget) this.history.shift()
    // “就按刚才的方案做”依赖最近一次回复。只精简模型输入，保留原始对话。
    if (this.history.length && size() > config.compactTarget) {
      const latest = this.history.at(-1)!
      const short = { ...latest, clarifications: latest.clarifications?.slice(-1), result: '' }
      this.history = [short]
      const room = Math.max(config.toolResultTokens, config.compactTarget - size())
      short.result = prefixWithin(latest.result, (text) => tokens(text) <= room)
    }
    // 在单独的模型输入副本中优先保留最新补充，避免每删除一条都重新分词整个上下文。
    if (this.answers.length > 1 && size() >= config.compactAt) {
      const answers = this.answers
      this.answers = answers.slice(-1)
      let room = config.compactTarget - size()
      for (let i = answers.length - 2; i >= 0 && room > 0; i--) {
        const cost = tokens(JSON.stringify(answers[i])) + 1
        if (cost > room) break
        room -= cost
        this.answers.unshift(answers[i])
      }
    }
    // Refill from newest to oldest. Account for each item once, including
    // when hundreds of small tool results are being compacted together.
    let room = config.compactTarget - size()
    for (let i = previous.length - 2; i >= 0 && room > 0; i--) {
      const cost = tokens(JSON.stringify(previous[i])) + 1
      if (cost > room) break
      room -= cost
      this.observations.unshift(previous[i])
    }
    const priorities = new Set(
      deciding ? [] : ['App.tsx', ...Object.keys(this.changes()), ...Object.keys(this.files)],
    )
    for (const path of priorities) {
      if (room <= 0) break
      if (!this.files[path]) continue
      const head = this.files[path].slice(0, fileExcerpt)
      const cost = tokens(JSON.stringify({ [path]: head }))
      if (cost <= room) {
        this.excerpts[path] = head
        room -= cost
      }
    }
    // A single oversized original instruction or clarification has priority.
    if (size() >= config.compactAt && this.observations.length) {
      const latest = this.observations.at(-1)!
      const value = JSON.stringify(latest.result)
      const excerpt = prefixWithin(value, (piece) => {
        latest.result = { truncated: true, excerpt: piece }
        return size() < config.compactAt
      })
      latest.result = { truncated: true, excerpt }
    }
    prompt = this.render(deciding)
    const count = fixedTokens + tokens(prompt)
    if (count > config.maxInputTokens)
      throw new ClientError(
        this.skills.length
          ? '输入超出预算，请减少选中的 Skill 或精简指令。'
          : '需求和必要信息已超过输入预算，请精简需求或补充内容。',
      )
    return { prompt, count, before, compacted: true }
  }
}
