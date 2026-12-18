import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronRight,
  FilePlus2,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
  Folder,
  Search,
} from 'lucide-react'
import Publish from './Publish'
import { SkillPicker, SkillChips } from './SkillPicker'
import type { SkillChoice } from '../shared/skills'
import { ModelMenu } from './ModelMenu'
import { useView, type Studio } from './useStudio'
import { defaultAspectRatio, type AspectRatio } from '../shared/model'
import { RatioPicker } from './RatioPicker'

export default function Modal({ s }: { s: Studio }) {
  const { bits, modal } = useView(),
    p = s.p
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(p?.name ?? '')
  const [query, setQuery] = useState('')
  const [prompt, setPrompt] = useState('')
  const [skills, setSkills] = useState<SkillChoice[]>([])
  const [ratio, setRatio] = useState<AspectRatio>(defaultAspectRatio)
  const [confirm, setConfirm] = useState(0)
  const matches = s.boot?.projects.filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()))
  const close = () => bits({ modal: null })
  useEffect(() => {
    dialog.current?.showModal()
    if (modal === 'projects') dialog.current?.querySelector('input')?.focus()
  }, [modal])
  if (!modal) return null
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      className={'modal ' + modal}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="modal-body">
        <div className="modal-head">
          <h2 id="dialog-title">
            {
              {
                new: '新建项目',
                publish: '发布游戏',
                history: '版本历史',
                projects: '我的项目',
                rename: '重命名项目',
                delete: '删除项目',
              }[modal]
            }
          </h2>
          <button className="icon-button" title="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {modal === 'publish' && p && <Publish s={s} />}
        {modal === 'new' && (
          <>
            <div className="new-composer">
              <SkillChips value={skills} change={setSkills} />
              <textarea
                aria-label="新游戏需求"
                autoFocus
                value={prompt}
                maxLength={4000}
                placeholder="今天想做一款什么游戏？"
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    prompt.trim() &&
                    s.boot?.model
                  ) {
                    e.preventDefault()
                    void s.make(prompt, ratio, skills)
                  }
                }}
              />
              <div className="compose-tools">
                <SkillPicker value={skills} change={setSkills} disabled={s.busy} />
                <ModelMenu s={s} />
                <RatioPicker value={ratio} onChange={setRatio} disabled={s.busy} />
                <div className="grow" />
                <button
                  className="primary small"
                  disabled={!prompt.trim() || s.busy || !s.boot?.model}
                  onClick={() => s.make(prompt, ratio, skills)}
                >
                  <ArrowUp />
                  开始生成
                </button>
              </div>
            </div>
            <button className="new-blank" type="button" onClick={() => s.make('', ratio)} disabled={s.busy}>
              <FilePlus2 /> 创建空白项目
            </button>
          </>
        )}
        {modal === 'projects' && (
          <>
            <div className="list-tools">
              <Search size={15} />
              <input
                aria-label="搜索项目"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索项目"
              />
              <button className="primary small" disabled={s.busy} onClick={() => bits({ modal: 'new' })}>
                <Plus />
                新建
              </button>
            </div>
            <div className="modal-list">
              {matches?.map((q) => (
                <button
                  key={q.id}
                  className="project-row"
                  disabled={s.busy}
                  onClick={() => (q.id === p?.id ? close() : s.pick(q.id))}
                >
                  <Folder />
                  <div className="grow">
                    <strong>{q.name}</strong>
                    <small>
                      {q.revision ? 'v' + q.revision : '空白项目'} ·{' '}
                      {new Date(q.updated).toLocaleString('zh-CN', { hour12: false })}
                    </small>
                  </div>
                  {q.id === p?.id ? <Check /> : <ChevronRight />}
                </button>
              ))}
              {!matches?.length && <p>{query.trim() ? '没有匹配的项目' : '还没有项目'}</p>}
            </div>
            {p && (
              <div className="modal-actions">
                <button className="danger" onClick={() => bits({ modal: 'delete' })}>
                  <Trash2 />
                  删除当前项目
                </button>
                <div className="grow" />
                <button onClick={() => bits({ modal: 'rename' })}>
                  <Pencil />
                  重命名当前项目
                </button>
              </div>
            )}
          </>
        )}
        {modal === 'history' && p && (
          <>
            <p>恢复会生成一个新版本，保留已有存档和已发布版本。</p>
            <div className="modal-list">
              {p.versions.map((v) => (
                <div key={v.revision} className="version-row">
                  <div>
                    <History size={15} />
                    <b>v{v.revision}</b>
                    <small>{new Date(v.created).toLocaleString('zh-CN', { hour12: false })}</small>
                  </div>
                  <p>{v.request}</p>
                  {p.revision === v.revision ? (
                    <strong className="good">当前版本</strong>
                  ) : (
                    <button
                      disabled={s.busy}
                      className="outline small"
                      onClick={() =>
                        confirm === v.revision ? s.restore(v.revision) : setConfirm(v.revision)
                      }
                    >
                      <RotateCcw />
                      {confirm === v.revision ? '确认恢复' : '恢复'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {modal === 'rename' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              s.rename(name)
            }}
          >
            <input
              className="rename-field"
              autoFocus
              maxLength={50}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="modal-actions">
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={!name.trim() || s.busy}>
                保存
              </button>
            </div>
          </form>
        )}
        {modal === 'delete' && p && (
          <>
            <p>将永久删除「{p.name}」的代码、历史版本、发布内容及所有玩家存档。</p>
            <div className="modal-actions">
              <button onClick={close}>取消</button>
              <button className="primary destructive" disabled={s.busy} onClick={s.remove}>
                确认删除
              </button>
            </div>
          </>
        )}
        {s.toast && <div className="notice">{s.toast}</div>}
      </div>
    </dialog>
  )
}
