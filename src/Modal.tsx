import { useEffect, useRef, useState } from 'react'
import { ArrowUp, FilePlus2, History, X } from 'lucide-react'
import ProjectList from './ProjectList'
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
  const [prompt, setPrompt] = useState('')
  const [skills, setSkills] = useState<SkillChoice[]>([])
  const [selectedRatio, setRatio] = useState<AspectRatio>()
  const ratio = selectedRatio ?? defaultAspectRatio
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
            {s.boot?.runningProjectId ? (
              <p>后台有任务正在生成。可以先创建空白项目，等任务结束后再发送需求。</p>
            ) : (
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
            )}
            <button
              className="new-blank"
              type="button"
              onClick={() => s.make('', selectedRatio)}
              disabled={s.navigationLocked}
            >
              <FilePlus2 /> 创建空白项目
            </button>
          </>
        )}
        {modal === 'projects' && <ProjectList s={s} />}
        {modal === 'history' && p && (
          <>
            <p>历史版本仅供预览。对话保持不变，AI 始终在最新保存的源码上继续开发。</p>
            <div className="modal-list">
              {p.versionHistory.map((v) => (
                <div key={v.revision} className="version-row">
                  <div>
                    <History size={15} />
                    <b>v{v.revision}</b>
                    <small>{new Date(v.created).toLocaleString('zh-CN', { hour12: false })}</small>
                  </div>
                  <p>
                    {v.mode === 'restore'
                      ? v.request.replace(/^恢复至 v(\d+)$/, '历史副本 · 源自 v$1')
                      : (v.parentRevision > 0 && v.parentRevision !== v.revision - 1
                          ? '基于 v' + v.parentRevision + ' · '
                          : '') + v.request}
                  </p>
                  {(s.previewRevision ?? p.revision) === v.revision ? (
                    <strong className="good">{s.previewRevision ? '预览中' : '最新版'}</strong>
                  ) : (
                    <button
                      className="outline small"
                      aria-label={'预览 v' + v.revision}
                      onClick={() => s.previewVersion(v.revision)}
                    >
                      {p.revision === v.revision ? '返回最新版' : '预览'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {s.toast && <div className="notice">{s.toast}</div>}
      </div>
    </dialog>
  )
}
