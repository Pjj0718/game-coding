import { useState, useRef, useEffect, useEffectEvent } from 'react'
import type { SkillChoice } from '../shared/skills'
import { create } from 'zustand'
import type { Project, ProjectRef, Boot, Files, Draft, Player, TaskReply } from '../shared/model'
import { defaultAspectRatio, filesSchema, maxVersionActions, type AspectRatio } from '../shared/model'
import { endpoint, api, stream } from './http'
import { compile, type Bundle } from './compiler'
import { probe } from './sandbox'

type Tab = 'preview' | 'code' | 'data'
type Modal = 'new' | 'history' | 'rename' | 'delete' | 'projects' | 'publish' | null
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
  label: string
  replies: TaskReply[]
  steps: string[]
  plan: string[]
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
  const [job, setJob] = useState<Job>()
  const [switching, setSwitching] = useState(false)
  const [reload, setReload] = useState(0)
  const [ready, setReady] = useState(false)
  const [dataEpoch, setEpoch] = useState(0)
  const [error, setError] = useState('')
  const [failure, setFailure] = useState('')
  const [toast, setToast] = useState('')
  const [modelMode, setModelMode] = useState<'single' | 'mixed'>('single')
  const [prompt, setPrompt] = useState('')
  const [selectedSkills, setSelectedSkills] = useState<SkillChoice[]>([])
  const [editorKey, setEditorKey] = useState(0)
  const ctrl = useRef<AbortController | null>(null)
  const bits = useView((s) => s.bits)
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(p?.files)
  const busy = !!job || switching
  useEffect(() => {
    if (!toast) return
    const timeout = setTimeout(() => setToast(''), 2800)
    return () => clearTimeout(timeout)
  }, [toast])
  useEffect(() => {
    const block = (e: BeforeUnloadEvent) => {
      if (dirty || job) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', block)
    return () => window.removeEventListener('beforeunload', block)
  }, [dirty, job])

  function accept(next: Project) {
    setProject(next)
    const { id, name, revision, updated, aspectRatio } = next
    setBoot((b) =>
      b
        ? {
            ...b,
            projects: [
              { id, name, revision, updated, aspectRatio },
              ...b.projects.filter((item) => item.id !== id),
            ],
          }
        : b,
    )
    setDraft(undefined)
    setError('')
    setFailure('')
  }
  async function open(id: string, info?: Boot) {
    const next = await api<Project>(endpoint(id) + '/view')
    if (info) setBoot(info)
    setProjectURL(id, !!projectInURL())
    accept(next)
    setBundle(undefined)
    setReady(false)
    setPrompt('')
    setSelectedSkills([])
    bits({
      tab: 'preview',
      path: 'App.tsx',
      modal: null,
      phone: false,
      chat: !next.revision || !!next.paused,
      expanded: false,
    })
    if (next.revision) {
      try {
        setBundle(await compile(next.files))
      } catch (e) {
        setFailure(message(e))
      }
    }
    return next
  }
  function showHome(replace = false) {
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
  function remain() {
    if (busy) return false
    return !dirty || window.confirm('放弃未保存的源码修改？')
  }
  const onNavigate = useEffectEvent(() => {
    if (!remain()) {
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
    if (remain()) showHome()
  }
  async function action(fn: () => Promise<void>) {
    if (busy) return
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
    remain() &&
    action(async () => {
      await open(id)
    })
  async function make(
    request = '',
    aspectRatio: AspectRatio = defaultAspectRatio,
    skills: SkillChoice[] = [],
  ) {
    if (!remain()) return
    await action(async () => {
      const created = await api<ProjectRef>('/api/projects', { template: 'blank', aspectRatio })
      const next = await open(created.id)
      if (request.trim()) await generate(next, request.trim(), skills)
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
    if (!p || p.revision || p.aspectRatio === aspectRatio) return
    return action(async () => {
      const ref = await api<ProjectRef>(endpoint(p.id) + '/ratio', {
        aspectRatio,
        revision: p.revision,
        previous: p.aspectRatio,
      })
      applyRatio(ref.id, aspectRatio, ref.updated)
    })
  }
  function rename(name: string) {
    if (!p || !name.trim()) return
    return action(async () => {
      await api(endpoint(p.id) + '/rename', { name: name.trim() })
      setProject({ ...p, name: name.trim() })
      setBoot(
        (b) =>
          b && {
            ...b,
            projects: b.projects.map((item) => (item.id === p.id ? { ...item, name: name.trim() } : item)),
          },
      )
      bits({ modal: null })
    })
  }
  async function remove() {
    if (!p || busy) return
    setSwitching(true)
    try {
      await api(endpoint(p.id) + '/delete', {})
      setBoot(undefined)
      setProject(undefined)
      setDraft(undefined)
      setBundle(undefined)
      setError('')
      bits({ modal: null })
      setToast('已删除「' + p.name + '」')
      await load(true)
    } catch (e) {
      setToast(message(e))
    } finally {
      setSwitching(false)
    }
  }
  async function run(
    project: Project,
    label: string,
    {
      manual,
      restore,
      reply,
      skills = [],
    }: { manual?: Files; restore?: number; reply?: string; skills?: SkillChoice[] },
  ) {
    if (ctrl.current) return
    const abort = new AbortController()
    ctrl.current = abort
    const { signal } = abort
    const paused = reply !== undefined ? project.paused : undefined
    const replies = [...(paused?.replies ?? [])]
    if (reply) replies.push({ question: paused?.reason === 'ask' ? paused.message : '', answer: reply })
    const steps: string[] = []
    let plan: string[] = []
    const step = (text: string) => {
      steps.push(text)
      setJob({ label, replies, plan, steps: [...steps], progress: '' })
    }
    const progress = (text: string) => setJob({ label, replies, plan, steps: [...steps], progress: text })
    setError('')
    progress('正在准备…')
    bits({ modal: null })
    try {
      let checked: { files: string; bundle: Bundle } | undefined
      let next: Draft
      if (restore !== undefined) {
        step('读取 v' + restore + ' 的源码快照')
        next = {
          mode: 'restore',
          summary: '已恢复至 v' + restore + ' 的源码，现有应用数据已保留。',
          files: await api<Files>(endpoint(project.id) + '/version/' + restore),
        }
      } else if (manual) {
        next = { mode: 'manual', summary: '手动编辑已保存，预览已更新。', files: manual }
        step('检查源码修改')
      } else {
        if (paused) setProject({ ...project, paused: undefined })
        const result = await stream(
          project.id,
          {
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
            if (e.type === 'plan') {
              plan = e.steps
              progress('更新计划')
            } else if (e.type === 'step') step(e.text)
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
        )
        signal.throwIfAborted()
        if ('paused' in result) {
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
      steps.push('预检通过，保存版本')
      setJob({ label, replies, plan, steps: [...steps], progress: '正在保存…', saving: true })
      const saved = await api<Project>(endpoint(project.id) + '/save', {
        ...next,
        actions: savedActions(steps),
        request: label,
        revision: project.revision,
        aspectRatio: project.aspectRatio,
      })
      accept(saved)
      if (!manual && !restore) setSelectedSkills([])
      setReady(false)
      setBundle(built)
      if (saved.versions[0].mode === 'restore') setToast('已恢复源码，业务数据保持不变')
      bits({ tab: 'preview', path: 'App.tsx', chat: false })
    } catch (e) {
      if (!manual && !restore) {
        setPrompt(reply || label)
        setSelectedSkills(skills)
      }
      if (signal.aborted) setToast('已停止，之前的版本仍可使用')
      else {
        setError(message(e))
        if (restore) setToast('恢复失败，已保留当前版本')
      }
    } finally {
      ctrl.current = null
      setJob(undefined)
    }
  }
  async function generate(project = p, text = prompt.trim(), skills = selectedSkills) {
    if (!project || !text || ctrl.current) return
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
      setPrompt('')
      setError('')
    })
  }
  function submit() {
    if (!p || busy || !boot?.model) return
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
  function restore(rev: number) {
    if (p && remain()) void run(p, '恢复至 v' + rev, { restore: rev })
  }
  function refresh() {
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
    dirty,
    busy,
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
    restore,
    rename,
    remove,
    pick,
    make,
    home,
    refresh,
    load,
    stop: () => ctrl.current?.abort(),
    files: draft || p?.files || {},
    onReady: () => {
      setReady(true)
      setFailure('')
    },
    fail: setFailure,
    edit: (path: string, value: string) =>
      setDraft((prev) => (!p?.revision && !value ? undefined : { ...(prev || p?.files), [path]: value })),
    reset: () => {
      setDraft(undefined)
      setEditorKey((v) => v + 1)
      setError('')
    },
    save: () => {
      if (draft && p && !busy) void run(p, '手动修改源码', { manual: draft })
    },
    data: () => setEpoch((v) => v + 1),
  }
}
export type Studio = ReturnType<typeof useStudio>
