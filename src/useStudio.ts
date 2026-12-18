import { useState, useRef, useEffect, useEffectEvent } from 'react'
import type { SkillChoice } from '../shared/skills'
import { create } from 'zustand'
import type {
  Project,
  ProjectRef,
  Boot,
  Files,
  Draft,
  Player,
  TaskReply,
  AgentUsage,
  AgentPhase,
  ActiveTask,
} from '../shared/model'
import { filesSchema, maxVersionActions, type AspectRatio } from '../shared/model'
import { endpoint, api, stream } from './http'
import { compile, type Bundle } from './compiler'
import { probe } from './sandbox'
import { readComposer, writeComposer } from './composerDraft'

type Tab = 'preview' | 'code' | 'data'
type Modal = 'new' | 'history' | 'projects' | 'publish' | null
type View = {
  tab: Tab
  modal: Modal
  expanded: boolean
  phone: boolean
  chat: boolean
  path: string
  bits: (v: Partial<View>) => void
}
export const useView = create<View>((set) => ({
  tab: 'preview',
  modal: null,
  expanded: false,
  phone: false,
  chat: false,
  path: 'App.tsx',
  bits: set,
}))
type Job = {
  phase?: AgentPhase
  runId?: string
  label: string
  usage?: AgentUsage
  replies: TaskReply[]
  actions: string[]
  progress: string
  saving?: boolean
}
const message = (e: unknown) => (e instanceof Error ? e.message : '服务异常，请重试')
const projectInURL = () => new URLSearchParams(location.search).get('project')

function setProjectURL(id: string | null, replace = false) {
  const url = new URL(location.href)
  if (id === url.searchParams.get('project')) return
  if (id) url.searchParams.set('project', id)
  else url.searchParams.delete('project')
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}

// Preserve skill provenance even on long runs with many tool calls.
function savedActions(steps: string[]) {
  const limit = maxVersionActions
  if (steps.length <= limit) return steps
  const keep = new Set<number>()
  steps.forEach((s, i) => {
    if (/^(自动触发|手动选用|沿用) Skill · /.test(s)) keep.add(i)
  })
  for (let i = steps.length - 1; i >= 0 && keep.size < limit; i--) keep.add(i)
  return steps.filter((_, i) => keep.has(i)).slice(-limit)
}

export function useStudio() {
  const [boot, setBoot] = useState<Boot>()
  const [p, setProject] = useState<Project>()
  const [draft, setDraft] = useState<Files>()
  const [bundle, setBundle] = useState<Bundle>()
  const [previewRevision, setPreviewRevision] = useState<number>()
  const [job, setJob] = useState<Job>()
  const [interrupted, setInterrupted] = useState<ActiveTask>()
  const [switching, setSwitching] = useState(false)
  const [reload, setReload] = useState(0)
  const [ready, setReady] = useState(false)
  const [dataEpoch, setEpoch] = useState(0)
  const [error, setError] = useState('')
  const [failure, setFailure] = useState('')
  const [toast, setToast] = useState('')
  const [modelMode, setModelMode] = useState<'single' | 'mixed'>('single')
  const [prompt, updatePrompt] = useState('')
  // 切换项目或刷新触发的旧回调也要拿到最新的草稿。
  const promptRef = useRef('')
  function setPrompt(value: string) {
    promptRef.current = value
    updatePrompt(value)
  }
  const [selectedSkills, setSelectedSkills] = useState<SkillChoice[]>([])
  const [editorKey, setEditorKey] = useState(0)
  const viewer = useRef<{ stop: () => void; detach: () => void; remember: () => void } | null>(null)
  const bits = useView((s) => s.bits)
  const workspace = p?.agentDraft?.files ?? p?.files
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(workspace)
  const busy = !!job || switching
  // 带编号的 AI 任务由服务端提交，切换页面只需断开进度订阅。手动保存仍依赖当前页面。
  const navigationLocked = switching || (!!job && !job.runId)
  const runningProjectId = boot?.runningProjectId
  const backgroundProject =
    runningProjectId !== p?.id ? boot?.projects.find((item) => item.id === runningProjectId) : undefined
  // 回到编辑器时同步其他标签页发起的任务，仅在有后台任务时轮询。
  useEffect(() => {
    if (busy || (!p && !runningProjectId)) return
    const ctrl = new AbortController()
    let refreshing = false
    const refresh = async () => {
      if (document.hidden || refreshing) return
      refreshing = true
      try {
        const info = await api<Boot>('/api/boot', undefined, ctrl.signal)
        if (!ctrl.signal.aborted && info.runningProjectId !== runningProjectId)
          setBoot(
            (current) =>
              current && { ...current, projects: info.projects, runningProjectId: info.runningProjectId },
          )
      } catch {
        // 下一次检查时恢复，网络波动不影响后台任务。
      } finally {
        refreshing = false
      }
    }
    const timer = runningProjectId ? setInterval(refresh, 5000) : undefined
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      ctrl.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [runningProjectId, p?.id, busy])
  useEffect(() => {
    if (p && !busy) writeComposer(p, { text: prompt, pending: interrupted })
    else if (p && busy) viewer.current?.remember()
  }, [p, busy, prompt, interrupted])
  useEffect(() => {
    if (!toast) return
    const timeout = setTimeout(() => setToast(''), 2800)
    return () => clearTimeout(timeout)
  }, [toast])
  useEffect(() => {
    const block = (e: BeforeUnloadEvent) => {
      if (dirty || (job && !job.runId)) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', block)
    return () => window.removeEventListener('beforeunload', block)
  }, [dirty, job])

  function accept(next: Project, keepPreview = false) {
    if (!keepPreview) setPreviewRevision(undefined)
    setInterrupted(undefined)
    setProject(next)
    const { id, name, revision, updated, aspectRatio } = next
    setBoot((b) =>
      b
        ? {
            ...b,
            runningProjectId: b.runningProjectId === id ? undefined : b.runningProjectId,
            projects: [
              { id, name, revision, updated, aspectRatio, hasConversation: next.conversation.length > 0 },
              ...b.projects.filter((item) => item.id !== id),
            ],
          }
        : b,
    )
    if (!keepPreview) setDraft(undefined)
    setError('')
    if (!keepPreview) setFailure('')
  }
  async function previewProject(next: Project) {
    setBundle(undefined)
    setReady(false)
    if (!next.revision) return
    try {
      setBundle(await compile(next.files))
    } catch (e) {
      setFailure(message(e))
    }
  }
  async function open(id: string, info?: Boot) {
    const { active, ...next } = await api<Project>(endpoint(id) + '/view')
    // 目标加载失败时保留原项目和订阅。成功后才交接，切换项目也保留浏览器历史。
    viewer.current?.detach()
    const cached = readComposer(next)
    const pendingId = cached?.pending?.id
    const settled =
      pendingId && next.conversation.some((item) => item.kind !== 'version' && item.id === pendingId)
    const pending = !active && !next.paused && !settled ? cached?.pending : undefined
    if (info) setBoot(info)
    setProjectURL(id, !!info)
    accept(next)
    setInterrupted(pending)
    // 补充请求刚发出就刷新时，原暂停编号仍在表示服务端还没有接收这条补充。
    const received =
      cached?.pending && (active || settled || (next.paused && next.paused.id !== cached.resumeId))
    const restored = cached?.nextText || (received ? '' : (cached?.text ?? ''))
    setPrompt(restored)
    setSelectedSkills([])
    bits({
      tab: 'preview',
      path: 'App.tsx',
      modal: null,
      phone: false,
      chat:
        !next.revision ||
        !!next.agentDraft ||
        !!next.paused ||
        !!active ||
        !!pending ||
        !!restored ||
        !!settled,
      expanded: false,
    })
    await previewProject(next)
    if (active) void run(next, active.request, { attach: active })
    return next
  }
  function showHome(replace = false) {
    viewer.current?.detach()
    setPreviewRevision(undefined)
    setInterrupted(undefined)
    setProjectURL(null, replace)
    setProject(undefined)
    setDraft(undefined)
    setBundle(undefined)
    setReady(false)
    setPrompt('')
    setSelectedSkills([])
    setError('')
    setFailure('')
    bits({ tab: 'preview', path: 'App.tsx', modal: null, chat: false, expanded: false, phone: false })
  }
  async function load(afterDelete = false) {
    setSwitching(true)
    try {
      const info = await api<Boot>('/api/boot')
      const id = projectInURL()
      const selected = afterDelete ? info.projects[0] : info.projects.find((q) => q.id === id)
      if (selected) await open(selected.id, info)
      else {
        setBoot(info)
        showHome(true)
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setSwitching(false)
    }
  }
  function canLeave() {
    if (navigationLocked) return false
    return !dirty || window.confirm('放弃未保存的源码修改？')
  }
  const onNavigate = useEffectEvent(() => {
    if (projectInURL() === p?.id) return
    if (!canLeave()) {
      setProjectURL(p?.id ?? null)
      return
    }
    if (projectInURL()) void load()
    else showHome()
  })
  useEffect(() => {
    void load()
    const navigate = () => onNavigate()
    window.addEventListener('popstate', navigate)
    return () => window.removeEventListener('popstate', navigate)
  }, [])
  function home() {
    // Embedded previews can have their own history entries.
    if (canLeave()) showHome()
  }
  async function action(fn: () => Promise<void>) {
    if (switching) return
    setSwitching(true)
    try {
      await fn()
    } catch (e) {
      setToast(message(e))
    } finally {
      setSwitching(false)
    }
  }
  const pick = (id: string) =>
    canLeave() &&
    action(async () => {
      await open(id)
    })
  async function make(request = '', aspectRatio?: AspectRatio, skills: SkillChoice[] = []) {
    if ((request.trim() && runningProjectId) || !canLeave()) return
    await action(async () => {
      // 只发送需避开的项目编号，未提交的文字留在当前标签页。
      const draftIds = boot?.projects
        .filter((q) => {
          if (q.revision) return false
          const cached = readComposer(q)
          return cached?.pending || cached?.text.trim() || (q.id === p?.id && (dirty || prompt.trim()))
        })
        .map((q) => q.id)
      const project = await api<ProjectRef>('/api/projects', { template: 'blank', aspectRatio, draftIds })
      const next = await open(project.id)
      if (request.trim()) {
        if (next.revision || next.conversation.length || next.paused || viewer.current) {
          setToast('项目已在其他页面使用，未自动发送新需求。')
          return
        }
        void generate(next, request.trim(), skills)
      }
    })
  }
  function applyRatio(id: string, aspectRatio: AspectRatio, updated: string) {
    // 不清空需求或尚未保存的源码，也不覆盖已打开的其他项目。
    setProject((q) => (q?.id === id ? { ...q, aspectRatio, updated } : q))
    setBoot(
      (b) =>
        b && { ...b, projects: b.projects.map((q) => (q.id === id ? { ...q, aspectRatio, updated } : q)) },
    )
    bits({ phone: false })
  }
  function chooseRatio(aspectRatio: AspectRatio) {
    if (!p || busy || p.revision || p.aspectRatio === aspectRatio) return
    return action(async () => {
      const ref = await api<ProjectRef>(endpoint(p.id) + '/ratio', {
        aspectRatio,
        revision: p.revision,
        previous: p.aspectRatio,
      })
      applyRatio(ref.id, aspectRatio, ref.updated)
    })
  }
  async function rename(id: string, name: string) {
    await api(endpoint(id) + '/rename', { name })
    setProject((current) => (current?.id === id ? { ...current, name } : current))
    setBoot(
      (b) =>
        b && {
          ...b,
          projects: b.projects.map((item) => (item.id === id ? { ...item, name } : item)),
        },
    )
  }
  async function remove(project: ProjectRef) {
    await api(endpoint(project.id) + '/delete', {})
    writeComposer(project)
    // 只有正在编辑的项目被删除时，才离开编辑器并加载下一项。
    if (project.id !== projectInURL()) {
      setBoot((b) => b && { ...b, projects: b.projects.filter((item) => item.id !== project.id) })
      return
    }
    setBoot(undefined)
    setProject(undefined)
    setDraft(undefined)
    setBundle(undefined)
    setError('')
    bits({ modal: null })
    setToast('已删除「' + project.name + '」')
    await load(true)
  }
  async function run(
    project: Project,
    label: string,
    {
      manual,
      reply,
      skills = [],
      attach,
    }: { manual?: Files; reply?: string; skills?: SkillChoice[]; attach?: ActiveTask },
  ) {
    if (viewer.current) return
    const abort = new AbortController()
    const { signal } = abort
    const paused = reply !== undefined ? project.paused : undefined
    const replies = [...(attach?.replies ?? paused?.replies ?? [])]
    if (reply) replies.push({ question: paused?.reason === 'ask' ? paused.message : '', answer: reply })
    const runId = manual ? undefined : (attach?.id ?? crypto.randomUUID())
    // 在首次快照到达之前也能点停止。等后端确认任务编号后再取消，避免先停止后启动。
    let connected = !!attach
    let stopRequested = false
    let stopping = false
    const requestStop = async () => {
      stopRequested = true
      if (!connected || stopping) return
      stopping = true
      try {
        await api(endpoint(project.id) + '/stop', { id: runId })
      } catch (e) {
        stopping = false
        if (viewer.current === session) setError('未能确认停止，请刷新查看任务。' + message(e))
      }
    }
    let steps: string[] = [...(attach?.actions ?? paused?.recentSteps ?? [])]
    let usage: AgentUsage | undefined = attach?.usage
    let phase: AgentPhase = attach?.phase ?? 'decide'
    let latest = attach?.progress ?? '正在准备…'
    const taskState = (): ActiveTask => ({
      id: runId!,
      request: label,
      replies,
      actions: steps,
      progress: latest,
      phase,
      usage,
    })
    const inputText = attach?.replies.at(-1)?.answer ?? (reply || label)
    const remember = () => {
      if (runId)
        writeComposer(project, {
          text: reply ?? inputText,
          nextText: promptRef.current,
          pending: taskState(),
          resumeId: paused?.id,
        })
    }
    const session = {
      remember,
      stop: runId ? requestStop : () => abort.abort(),
      detach() {
        remember()
        window.removeEventListener('pagehide', remember)
        viewer.current = null
        setJob(undefined)
        // 刚发送就离开时先等服务器确认接收，否则可能连同生成请求一起取消。
        if (connected) abort.abort()
      },
    }
    viewer.current = session
    if (runId) setBoot((b) => b && { ...b, runningProjectId: project.id })
    const progress = (text: string) => {
      latest = text
      setJob({ runId, phase, label, replies, usage, actions: steps, progress: text })
    }
    const step = (text: string) => {
      steps = [...steps, text].slice(-maxVersionActions)
      progress(text)
    }
    setInterrupted(undefined)
    remember()
    window.addEventListener('pagehide', remember)
    setError('')
    progress(attach ? '正在重新连接原任务…' : latest)
    bits({ modal: null })
    try {
      let checked: { files: string; bundle: Bundle } | undefined
      let next: Draft
      if (manual) {
        next = { mode: 'manual', summary: '手动编辑已保存，预览已更新。', files: manual }
        step('检查源码修改')
      } else {
        if (paused) setProject({ ...project, paused: undefined })
        const result = await stream(
          project.id,
          {
            runId,
            prompt: paused ? reply || '继续' : label,
            revision: project.revision,
            aspectRatio: project.aspectRatio,
            local: false,
            skills: skills.length ? skills.map(({ id, revision }) => ({ id, revision })) : undefined,
            resume: paused?.id,
            hasReply: paused ? !!reply : undefined,
          },
          signal,
          (e) => {
            if (e.type === 'snapshot') {
              connected = true
              if (stopRequested) void requestStop()
              if (viewer.current !== session) return abort.abort()
              steps = e.task.actions
              usage = e.task.usage
              phase = e.task.phase ?? phase
              progress(e.task.progress)
            } else if (viewer.current !== session) return
            else if (e.type === 'phase') {
              phase = e.phase
              setJob((prev) => prev && { ...prev, phase })
            } else if (e.type === 'usage') {
              usage = e
              setJob((prev) => prev && { ...prev, usage: e })
            } else if (e.type === 'plan') progress('更新计划 · ' + e.steps.length + ' 步')
            else if (e.type === 'step') step(e.text)
            else progress(e.text)
          },
          async ({ files, kind }) => {
            signal.throwIfAborted()
            const parsed = filesSchema.parse(files)
            const built = await compile(parsed)
            signal.throwIfAborted()
            if (kind === 'preview') {
              await probe(built, project.id, signal, project.aspectRatio)
              checked = { files: JSON.stringify(parsed), bundle: built }
            }
          },
          attach?.id,
        )
        if (viewer.current !== session) return
        signal.throwIfAborted()
        if ('stopped' in result) {
          const { task: stopped, agentDraft } = result.stopped
          if (stopped) {
            writeComposer(project)
            setProject((prev) => {
              if (!prev || prev.stopped?.some((item) => item.id === stopped.id)) return prev
              return {
                ...prev,
                agentDraft: agentDraft ?? prev.agentDraft,
                stopped: [...(prev.stopped ?? []), stopped],
                conversation: [...prev.conversation, { kind: 'stopped', id: stopped.id }],
              }
            })
          } else {
            if (!promptRef.current) setPrompt(inputText)
            setInterrupted(taskState())
          }
          setToast(agentDraft ? '已停止，继续对话会沿用草稿' : '已停止，之前的版本仍可使用')
          return
        }
        if ('sync' in result) {
          const fresh = await api<Project>(endpoint(project.id) + '/view', undefined, signal)
          signal.throwIfAborted()
          const stopped = fresh.stopped?.some((item) => item.id === runId)
          const answered = fresh.conversation.some(
            (item) => (item.kind === 'chat' || item.kind === 'analysis') && item.id === runId,
          )
          if (answered && fresh.revision === project.revision) {
            accept(fresh, true)
            setSelectedSkills([])
            bits({ expanded: false, chat: true })
            return
          }
          if (fresh.revision === project.revision && !fresh.paused && !stopped)
            throw Error('原任务已结束，未找到结果。已保留输入。')
          writeComposer(project)
          accept(fresh, !!stopped && fresh.revision === project.revision)
          setSelectedSkills([])
          if (fresh.paused || stopped) {
            bits({ expanded: false, chat: true })
            return
          }
          // 新版本需异步编译，不能把上一版的代码先挂进新版预览再启动第二次。
          setBundle(undefined)
          setReady(false)
          const preview = checked as { files: string; bundle: Bundle } | undefined
          try {
            const built =
              preview && preview.files === JSON.stringify(fresh.files)
                ? preview.bundle
                : await compile(fresh.files)
            signal.throwIfAborted()
            setBundle(built)
          } catch (error) {
            signal.throwIfAborted()
            setBundle(undefined)
            setFailure(message(error))
          }
          bits({ tab: 'preview', path: 'App.tsx', chat: !!promptRef.current })
          return
        }
        if ('paused' in result) {
          writeComposer(project)
          setSelectedSkills([])
          setProject({ ...project, paused: result.paused })
          bits({ expanded: false, chat: true })
          return
        }
        next = result
      }
      signal.throwIfAborted()
      if (!filesSchema.safeParse(next.files).success)
        throw Error('项目文件不符合规范，请检查入口和文件类型。')
      let built: Bundle
      if (checked && checked.files === JSON.stringify(next.files)) built = checked.bundle
      else {
        step('编译 ' + Object.keys(next.files).length + ' 个文件')
        built = await compile(next.files)
        signal.throwIfAborted()
        step('在沙箱中检查页面启动')
        await probe(built, project.id, signal, project.aspectRatio)
      }
      signal.throwIfAborted()
      steps = [...steps, '预检通过，保存版本']
      setJob({ label, replies, usage, actions: steps, progress: '正在保存…', saving: true })
      const saved = await api<Project>(endpoint(project.id) + '/save', {
        ...next,
        actions: savedActions(steps),
        request: label,
        revision: project.revision,
        draftId: project.agentDraft?.id,
        aspectRatio: project.aspectRatio,
      })
      accept(saved)
      if (!manual) setSelectedSkills([])
      setReady(false)
      setBundle(built)
      bits({ tab: 'preview', path: 'App.tsx', chat: false })
    } catch (e) {
      if (viewer.current !== session) return
      if (!manual) {
        if (!promptRef.current) setPrompt(inputText)
        if (!signal.aborted && runId) setInterrupted(taskState())
        setSelectedSkills(skills)
      }
      if (signal.aborted) setToast('已停止，之前的版本仍可使用')
      else setError(message(e))
    } finally {
      window.removeEventListener('pagehide', remember)
      if (viewer.current === session) {
        viewer.current = null
        setJob(undefined)
        if (runId)
          setBoot((b) => (b?.runningProjectId === project.id ? { ...b, runningProjectId: undefined } : b))
      }
    }
  }
  function stop() {
    viewer.current?.stop()
  }
  async function generate(project = p, text = prompt.trim(), skills = selectedSkills) {
    if (!project || !text || viewer.current) return
    setPrompt('')
    bits({ chat: true })
    await run(project, text, { skills })
  }
  function discardTask() {
    if (!p?.paused || busy) return
    const id = p.paused.id
    return action(async () => {
      await api(endpoint(p.id) + '/discard', { id })
      setProject({ ...p, paused: undefined })
      setError('')
    })
  }
  function submit() {
    if (!p || busy || !boot?.model) return
    if (backgroundProject) {
      setToast('「' + backgroundProject.name + '」仍在生成，完成后即可发送。')
      return
    }
    if (dirty) {
      setToast('请先保存或撤销源码修改')
      bits({ tab: 'code', chat: false })
      return
    }
    if (p.paused) {
      if (p.paused.reason === 'ask' && !prompt.trim()) return
      setPrompt('')
      bits({ chat: true })
      void run(p, p.paused.request, { reply: prompt.trim() })
    } else void generate()
  }
  function previewVersion(revision: number) {
    if (!p) return
    setPreviewRevision(revision === p.revision ? undefined : revision)
    bits({ modal: null, tab: 'preview', chat: false })
  }
  function refresh() {
    if (previewRevision && useView.getState().tab === 'preview') {
      setReload((v) => v + 1)
      return
    }
    setEpoch((v) => v + 1)
    setReload((v) => v + 1)
    setFailure('')
    setReady(false)
    if (!bundle && p?.revision)
      void compile(p.files)
        .then(setBundle)
        .catch((e) => setFailure(message(e)))
  }
  return {
    boot,
    p,
    job,
    interrupted,
    dismissInterrupted: () => setInterrupted(undefined),
    dirty,
    busy,
    navigationLocked,
    backgroundProject,
    error,
    toast,
    ready,
    modelMode,
    bundle,
    reload,
    failure,
    prompt,
    dataEpoch,
    editorKey,
    setPrompt,
    selectedSkills,
    setSelectedSkills,
    setError,
    setModelMode,
    setPlayer: (player: Player) => setBoot((b) => b && { ...b, player }),
    setToast,
    submit,
    chooseRatio,
    applyRatio,
    discardTask,
    previewRevision,
    previewVersion,
    rename,
    remove,
    pick,
    make,
    home,
    refresh,
    load,
    stop,
    files: draft ?? workspace ?? {},
    onReady: () => {
      setReady(true)
      setFailure('')
    },
    fail: setFailure,
    edit: (path: string, value: string) =>
      setDraft((prev) =>
        !p?.revision && !p?.agentDraft && !value ? undefined : { ...(prev ?? workspace), [path]: value },
      ),
    reset: () => {
      setDraft(undefined)
      setEditorKey((v) => v + 1)
      setError('')
    },
    save: () => {
      const manual = draft ?? p?.agentDraft?.files
      if (manual && p && !busy) void run(p, dirty ? '手动修改源码' : '保存工作草稿', { manual })
    },
    data: () => setEpoch((v) => v + 1),
  }
}
export type Studio = ReturnType<typeof useStudio>
