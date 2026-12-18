import { useState, useRef, useEffect, Suspense, lazy } from 'react'
import {
  LoaderCircle,
  Database,
  Play,
  Undo2,
  FileCode2,
  Braces,
  Columns2,
  AlertCircle,
  Search,
  Check,
  CircleDashed,
} from 'lucide-react'
import type { Files, Project, Row } from '../shared/model'
import { api, endpoint } from './http'
import { mount } from './sandbox'
import { compile, type Bundle } from './compiler'
const Editor = lazy(() => import('./Editor'))

export function Loading({ text = '加载中…' }: { text?: string }) {
  return (
    <div className="loading">
      <LoaderCircle size={19} className="spin" />
      {text}
    </div>
  )
}
export function Preview({
  bundle,
  id,
  ready,
  fail,
  onData,
  temporary = false,
}: {
  bundle: Bundle
  id: string
  ready: () => void
  fail: (m: string) => void
  onData?: () => void
  temporary?: boolean
}) {
  const el = useRef<HTMLIFrameElement>(null)
  const hooks = useRef({ ready, fail, onData })
  hooks.current = { ready, fail, onData }
  useEffect(
    () =>
      mount(el.current!, bundle, id, {
        temporary,
        ready: () => hooks.current.ready(),
        error: (e) => hooks.current.fail(e),
        onData: () => hooks.current.onData?.(),
      }),
    [bundle, id, temporary],
  )
  return <iframe ref={el} title="应用预览" sandbox="allow-scripts allow-forms" />
}
// 独立加载和运行历史快照。预览异常不会传给编辑器、对话卡片或发布校验。
export function HistoryPreview({ id, revision }: { id: string; revision: number }) {
  const [bundle, setBundle] = useState<Bundle>()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    void api<Files>(endpoint(id) + '/version/' + revision, undefined, ctrl.signal)
      .then(compile)
      .then((result) => {
        if (!ctrl.signal.aborted) setBundle(result)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : '无法加载此版本')
      })
    return () => ctrl.abort()
  }, [id, revision])
  if (error)
    return (
      <div className="overlay" role="alert">
        <CircleDashed />
        <b>无法预览 v{revision}</b>
        <pre>{error}</pre>
      </div>
    )
  return (
    <>
      {bundle && <Preview bundle={bundle} id={id} temporary ready={() => setReady(true)} fail={setError} />}
      {!ready && (
        <div className="overlay">
          <Loading text={'正在加载 v' + revision} />
        </div>
      )}
    </>
  )
}
export function FileIcon({ path }: { path: string }) {
  return path.endsWith('css') ? (
    <Braces className="purple" size={15} />
  ) : (
    <FileCode2 className="blue" size={15} />
  )
}
export function CodePanel({
  visible,
  p,
  current,
  files,
  change,
  select,
  run,
  reset,
  dirty,
  busy,
  error,
}: {
  visible: boolean
  p: Project
  current: string
  files: Files
  change: (path: string, value: string) => void
  select: (s: string) => void
  run: () => void
  reset: () => void
  dirty: boolean
  busy: boolean
  error: string
}) {
  // Keep the editor's cursor, scroll position and undo history across preview switches.
  const [opened, setOpened] = useState(visible)
  useEffect(() => {
    if (visible) setOpened(true)
  }, [visible])
  const [compare, setCompare] = useState<Files>()
  const [loading, setLoading] = useState(false)
  const [issue, setIssue] = useState('')
  if (!opened && !visible) return null
  const parentRevision = p.versions.find((v) => v.revision === p.revision)?.parentRevision ?? 0
  const draftChanged = !!Object.keys(p.agentDraft?.changes ?? {}).length
  async function toggle() {
    if (compare) {
      if (!Object.hasOwn(files, current)) select('App.tsx')
      setCompare(undefined)
      return
    }
    if (dirty || draftChanged) {
      setCompare(p.files)
      return
    }
    setLoading(true)
    try {
      setCompare(await api<Files>(endpoint(p.id) + '/version/' + parentRevision))
    } catch (e) {
      setIssue((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  const paths = [...new Set([...Object.keys(files), ...Object.keys(compare || {})])]
  if (!paths.length) paths.push('App.tsx')
  const active = paths.includes(current) ? current : paths[0]
  return (
    <div className={visible ? 'code-panel' : 'code-panel hidden'} role="region" aria-label="代码编辑区">
      <div className="code-menu">
        <span className="code-current">
          <FileIcon path={active} />
          <span title={active}>{active}</span>
          {compare ? (
            <small>对比 {dirty || draftChanged ? '已保存版本' : 'v' + parentRevision}</small>
          ) : (
            draftChanged && <small>工作草稿</small>
          )}
        </span>
        <select aria-label="选择源码文件" value={active} onChange={(e) => select(e.target.value)}>
          {paths.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <div className="grow" />
        {(dirty || draftChanged || parentRevision > 0) && (
          <button title={compare ? '返回编辑' : '查看差异'} disabled={busy || loading} onClick={toggle}>
            <Columns2 />
            {compare ? '返回编辑' : '查看差异'}
          </button>
        )}
        {dirty && (
          <button
            title="撤销修改"
            onClick={() => {
              setCompare(undefined)
              reset()
            }}
            disabled={busy}
          >
            <Undo2 />
            撤销修改
          </button>
        )}
        <button className="primary small" onClick={run} disabled={busy || (!dirty && !draftChanged)}>
          <Play />
          保存并运行
        </button>
      </div>
      <div className="code-flex">
        <div className="files" role="group" aria-label="项目文件">
          <h3>项目文件</h3>
          {paths.map((path) => (
            <button
              key={path}
              className={path === active ? 'file-active' : ''}
              aria-pressed={path === active}
              title={path}
              onClick={() => select(path)}
            >
              <FileIcon path={path} />
              <span>{path}</span>
              {(compare || p.files)[path] !== files[path] && <b />}
            </button>
          ))}
        </div>
        <Suspense fallback={<Loading text="加载编辑器" />}>
          <Editor
            key={p.revision + '-' + active}
            name={active}
            value={files[active] || ''}
            compare={compare ? (compare[active] ?? '') : undefined}
            onChange={(value) => change(active, value)}
            readOnly={busy}
          />
        </Suspense>
      </div>
      {(error || issue) && (
        <div className="compile-issue">
          <AlertCircle />
          {error || issue}
        </div>
      )}
    </div>
  )
}
export function DataPanel({ id, epoch, store }: { id: string; epoch: number; store: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [source, setSource] = useState('')
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api<Row[]>(endpoint(id) + '/records')
      .then((r) => {
        if (active) {
          setRows(r)
          setError('')
        }
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, epoch])
  const collections = [...new Set(rows.map((r) => r.collection))]
  const table = collections.includes(source) ? source : collections[0]
  const visible = rows.filter((r) => r.collection === table)
  const fields = [...new Set(visible.flatMap((r) => Object.keys(r.body)))]
  const filtered = visible.filter((r) =>
    JSON.stringify(r.body).toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <div className="data-panel">
      <div className="db-head">
        <div>
          <Database size={18} />
          <strong>试玩数据</strong>
        </div>
        <small>
          <Check size={14} />
          {store}
        </small>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <p className="notice">{error}</p>
      ) : !rows.length ? (
        <div className="empty">
          <CircleDashed size={30} />
          <h3>还没有数据</h3>在预览中添加记录后就可以在这里查看。
        </div>
      ) : (
        <>
          <div className="db-controls">
            <select
              aria-label="数据集合"
              value={table}
              onChange={(e) => {
                setSource(e.target.value)
                setFilter('')
              }}
            >
              {collections.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <span>{filtered.length} 条记录</span>
            <div className="grow" />
            <label>
              <Search size={15} />
              <input placeholder="搜索记录" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </label>
          </div>
          <div className="grid-table">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  {fields.map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => (
                  <tr key={r.id}>
                    <td>{i + 1}</td>
                    {fields.map((k) => (
                      <td key={k}>
                        {typeof r.body[k] === 'object'
                          ? JSON.stringify(r.body[k])
                          : String(r.body[k] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
