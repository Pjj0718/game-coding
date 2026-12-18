import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Folder, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import type { ProjectRef } from '../shared/model'
import { useView, type Studio } from './useStudio'

type ProjectAction = { kind: 'rename' | 'delete'; project: ProjectRef }

export default function ProjectList({ s }: { s: Studio }) {
  const bits = useView((state) => state.bits)
  const [query, setQuery] = useState('')
  const [action, setAction] = useState<ProjectAction>()
  const matches = s.boot?.projects.filter((q) => q.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <div className="list-tools">
        <Search size={15} />
        <input
          aria-label="搜索项目"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索项目"
        />
        <button
          className="primary small"
          disabled={s.navigationLocked}
          onClick={() => bits({ modal: 'new' })}
        >
          <Plus />
          新建
        </button>
      </div>
      <div className="modal-list">
        {matches?.map((project) => {
          const current = project.id === s.p?.id
          const running = project.id === s.boot?.runningProjectId
          return (
            <div className="project-row" key={project.id} role="group" aria-label={project.name}>
              <button
                className="project-open grow"
                aria-current={current ? 'true' : undefined}
                disabled={s.navigationLocked}
                onClick={() => (current ? bits({ modal: null }) : s.pick(project.id))}
              >
                {current ? <Check className="purple" /> : <Folder />}
                <span className="grow">
                  <strong title={project.name}>{project.name}</strong>
                  <small>
                    {running && 'AI 执行中 · '}
                    {project.revision
                      ? 'v' + project.revision
                      : project.hasConversation
                        ? '已有对话'
                        : '空白项目'}{' '}
                    · {new Date(project.updated).toLocaleString('zh-CN', { hour12: false })}
                  </small>
                </span>
              </button>
              <button
                className="project-action"
                disabled={s.busy || running}
                aria-haspopup="dialog"
                onClick={() => setAction({ kind: 'rename', project })}
              >
                <Pencil />
                重命名
              </button>
              <button
                className="project-action danger"
                disabled={s.busy || running}
                aria-haspopup="dialog"
                onClick={() => setAction({ kind: 'delete', project })}
              >
                <Trash2 />
                删除
              </button>
            </div>
          )
        })}
        {!matches?.length && <p>{query.trim() ? '没有匹配的项目' : '还没有项目'}</p>}
      </div>
      {action && <ProjectDialog s={s} action={action} close={() => setAction(undefined)} />}
    </>
  )
}

function ProjectDialog({ s, action, close }: { s: Studio; action: ProjectAction; close: () => void }) {
  const { project, kind } = action
  const deleting = kind === 'delete'
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(project.name)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.select()
  }, [])
  function dismiss() {
    dialog.current?.close()
    close()
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pending || s.busy || (!deleting && !name.trim())) return
    setPending(true)
    setError('')
    try {
      if (deleting) await s.remove(project)
      else await s.rename(project.id, name.trim())
      dismiss()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试')
      setPending(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className={'modal project-dialog ' + kind}
      aria-labelledby="project-dialog-title"
      aria-describedby={deleting ? 'project-delete-warning' : undefined}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!pending) dismiss()
      }}
      onMouseDown={(e) => {
        if (!pending && e.target === dialog.current) dismiss()
      }}
    >
      <form className="modal-body" onSubmit={submit}>
        <div className="modal-head">
          <h2 id="project-dialog-title">{deleting ? '删除项目' : '重命名项目'}</h2>
          <button type="button" className="icon-button" title="关闭" onClick={dismiss} disabled={pending}>
            <X />
          </button>
        </div>
        {deleting ? (
          <p id="project-delete-warning">
            将永久删除「<strong>{project.name}</strong>」的代码、历史版本、发布内容及所有玩家存档。
            {project.id === s.p?.id && s.dirty && '当前未保存的修改也会丢失。'}此操作无法撤销。
          </p>
        ) : (
          <input
            className="rename-field"
            aria-label="项目名称"
            maxLength={50}
            value={name}
            disabled={pending}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        {error && (
          <div role="alert" className="notice">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" onClick={dismiss} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            className={deleting ? 'primary destructive' : 'primary'}
            disabled={pending || s.busy || (!deleting && !name.trim())}
          >
            {deleting ? '确认删除' : '保存'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
