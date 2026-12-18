import { useRef, useState, useEffect, type KeyboardEvent } from 'react'
import {
  Paperclip,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  LoaderCircle,
  MessageSquareText,
  Square,
  X,
  CircleAlert,
  Sparkles,
  FolderOpen,
  Clock3,
  Layers,
} from 'lucide-react'
import { useView, type Studio } from './useStudio'
import { FileIcon } from './panels'
import { RatioPicker } from './RatioPicker'
import { SkillPicker, SkillChips } from './SkillPicker'
import { ModelMenu } from './ModelMenu'
import type { TaskReply } from '../shared/model'

export function Identity({ label }: { label?: string }) {
  return (
    <div className="identity">
      <img src="/game.svg" alt="" width="22" height="22" />
      <b>game coding</b>
      {label && <small>{label}</small>}
    </div>
  )
}

function Messages({ request, replies }: { request: string; replies?: TaskReply[] }) {
  return (
    <>
      {request && <div className="user-msg">{request}</div>}
      {replies?.map(({ question, answer }, index) => (
        <div className="chat-reply" key={index}>
          {question && (
            <>
              <Identity />
              <p>{question}</p>
            </>
          )}
          <div className="user-msg">{answer}</div>
        </div>
      ))}
    </>
  )
}

export function Chat({ s }: { s: Studio }) {
  const p = s.p!
  const { bits, chat } = useView()
  const [open, setOpen] = useState<number>()
  const [filesOpen, setFilesOpen] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const attachment = useRef<HTMLInputElement>(null)
  const [hint, setHint] = useState(false)
  const v = p.versions[0]
  const example = v?.mode === 'example'
  const source = p.files['App.tsx'] ?? ''
  const ledger = !!p.files['Charts.tsx'] && source.includes('transactions')
  const theme = source.includes('const dark = true') ? '切换为浅色模式' : '切换为深色模式'
  const suggestions = ledger
    ? [source.includes('const budget = 0') ? '增加月度预算提醒' : '取消月度预算', theme]
    : !p.revision
      ? ['做一款小兔跳跃游戏', '做一款糖果翻牌游戏']
      : ['增加难度选择', '优化触屏操作']
  useEffect(() => {
    const el = container.current
    if (el) el.scrollTop = el.scrollHeight
  }, [p.revision, s.job?.steps.length, p.paused, s.error, chat])
  useEffect(() => {
    const el = box.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(144, Math.max(55, el.scrollHeight)) + 'px'
    }
  }, [s.prompt])
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      s.submit()
    }
  }
  const choose = (text: string) => {
    s.setPrompt(text)
    box.current?.focus()
  }
  return (
    <aside className="chat" id="agent-chat" aria-label="编程智能体对话">
      <div className="chat-heading">
        <MessageSquareText size={17} />
        <span>智能体对话</span>
      </div>
      <div className="thread" ref={container}>
        {!v && !s.job && !p.paused && (
          <div className="intro">
            <Identity />
            <p>想做一款什么样的单人游戏？告诉我玩法、画风和需要保存的进度。</p>
            <small>可在输入框下方调整画面比例，首版保存后锁定。</small>
          </div>
        )}
        {[...p.versions].reverse().map((item) => {
          const latest = item.revision === p.revision
          const expanded = open === item.revision
          return (
            <div className="turn" key={item.revision}>
              <Messages request={item.request} replies={item.replies} />
              <Identity
                label={
                  {
                    example: '内置示例',
                    manual: '手动编辑',
                    model: '',
                    restore: '版本恢复',
                    local: '历史模板',
                  }[item.mode]
                }
              />
              <p>{item.summary}</p>
              {item.actions.length > 0 && (
                <>
                  <button
                    className="activity"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? undefined : item.revision)}
                  >
                    <Check />
                    已完成 {item.actions.length} 步{expanded ? <ChevronDown /> : <ChevronRight />}
                  </button>
                  {expanded && (
                    <ul className="steps">
                      {item.actions.map((a, i) => (
                        <li key={i}>
                          <Check />
                          {a}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {latest && (
                <div className="artifact">
                  <div className="artifact-head">
                    <div className="artifact-icon">
                      <Layers size={18} />
                    </div>
                    <div className="grow">
                      <strong>{p.name}</strong>
                      <small>
                        {example ? '示例项目' : '当前版本'} · v{item.revision}
                      </small>
                    </div>
                    <button
                      className="icon-button"
                      title="查看代码"
                      onClick={() => bits({ tab: 'code', chat: false })}
                    >
                      <FileCode2 />
                    </button>
                  </div>
                  <div className="artifact-bottom">
                    <button
                      className="file-link"
                      aria-expanded={filesOpen}
                      onClick={() => setFilesOpen(!filesOpen)}
                    >
                      <FolderOpen />
                      {Object.keys(p.files).length} 个文件{filesOpen ? <ChevronDown /> : <ChevronRight />}
                    </button>
                    <span className={'status ' + (s.failure ? 'bad' : s.ready ? 'good' : '')}>
                      {s.failure ? (
                        <CircleAlert />
                      ) : s.ready ? (
                        <Check />
                      ) : (
                        <LoaderCircle className="spin" />
                      )}
                      {s.failure ? '预览异常' : s.ready ? '运行中' : '启动中'}
                    </span>
                  </div>
                  {filesOpen && (
                    <div className="inline-files">
                      {Object.keys(p.files).map((k) => (
                        <button key={k} onClick={() => bits({ tab: 'code', path: k, chat: false })}>
                          <FileIcon path={k} />
                          {k}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {!latest && (
                <button className="history-link" onClick={() => bits({ modal: 'history' })}>
                  <Clock3 />
                  版本 v{item.revision}
                  <ChevronRight />
                </button>
              )}
            </div>
          )
        })}
        {s.job && (
          <div className="turn running">
            <Messages request={s.job.label} replies={s.job.replies} />
            <Identity label="执行中" />
            {s.job.plan.length > 0 && (
              <ol className="task-plan">
                {s.job.plan.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ol>
            )}
            <ul className="steps">
              {s.job.steps.map((text, i) => (
                <li key={i}>
                  <Check />
                  {text}
                </li>
              ))}
              <li>
                <LoaderCircle className="spin" />
                {s.job.progress || '处理中…'}
              </li>
            </ul>
          </div>
        )}
        {p.paused && !s.job && (
          <div className="turn">
            <Messages request={p.paused.request} replies={p.paused.replies} />
            <Identity label={p.paused.reason === 'ask' ? '等待补充' : '已暂停'} />
            <div className="paused-task" role="status">
              <p>{p.paused.message}</p>
              {!!p.paused.recentSteps?.length && (
                <details className="pause-steps">
                  <summary>查看暂停前的操作</summary>
                  <ol>
                    {p.paused.recentSteps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </details>
              )}
              {!!p.paused.skills?.length && (
                <small>本次 Skill　{p.paused.skills.map((item) => item.name).join('、')}</small>
              )}
              {p.paused.plan.length > 0 && (
                <ol className="task-plan">
                  {p.paused.plan.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ol>
              )}
              <small>
                草稿保留至 {new Date(p.paused.expires).toLocaleTimeString('zh-CN', { hour12: false })}
                ，继续后重新计算本段预算。
              </small>
              <div>
                {p.paused.reason !== 'ask' && (
                  <button className="primary small" disabled={s.busy} onClick={s.submit}>
                    {s.prompt.trim() ? '发送补充并继续' : '继续任务'}
                  </button>
                )}
                <button className="outline small" disabled={s.busy} onClick={s.discardTask}>
                  放弃任务
                </button>
              </div>
            </div>
          </div>
        )}
        {s.error && (
          <div className="notice" role="alert">
            <CircleAlert />
            {s.error}
            <button title="关闭" onClick={() => s.setError('')}>
              <X />
            </button>
          </div>
        )}
      </div>
      <div className="compose-area">
        {!s.busy && !s.error && !p.paused && (
          <div className="quick">
            {suggestions.map((text) => (
              <button key={text} onClick={() => choose(text)}>
                {text}
                <ArrowUpRight />
              </button>
            ))}
          </div>
        )}
        <div className="composer">
          {!s.busy && !p.paused && <SkillChips value={s.selectedSkills} change={s.setSelectedSkills} />}
          <textarea
            ref={box}
            maxLength={4000}
            value={s.prompt}
            onChange={(e) => s.setPrompt(e.target.value)}
            onKeyDown={key}
            disabled={!!s.job}
            placeholder={
              s.job
                ? '正在生成，请稍候…'
                : p.paused
                  ? '补充要求后发送，继续当前任务…'
                  : p.revision
                    ? '描述你想做的改动…'
                    : '描述你想创作的游戏…'
            }
            aria-label="输入需求"
          />
          <div className="compose-tools">
            <input
              ref={attachment}
              hidden
              type="file"
              accept=".txt,.md"
              aria-label="导入需求文本"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (!file) return
                if (!/\.(txt|md)$/i.test(file.name) || file.size > 16000) {
                  s.setToast('请选择 4000 字以内的 TXT 或 Markdown 文件')
                  return
                }
                try {
                  const next = [s.prompt, (await file.text()).trim()].filter(Boolean).join('\n')
                  if (next.length > 4000) {
                    s.setToast('需求合计不能超过 4000 字')
                    return
                  }
                  choose(next)
                } catch {
                  s.setToast('读取失败，请检查文件后重试')
                }
              }}
            />
            <button
              className="icon-button"
              title="导入需求文本"
              disabled={s.busy}
              onClick={() => attachment.current?.click()}
            >
              <Paperclip />
            </button>
            <div
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setHint(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && hint) {
                  e.stopPropagation()
                  setHint(false)
                  e.currentTarget.querySelector('button')?.focus()
                }
              }}
            >
              <button
                className="icon-button"
                title="提示示例"
                disabled={s.busy}
                aria-expanded={hint}
                onClick={() => setHint(!hint)}
              >
                <Sparkles />
              </button>
              {hint && (
                <div className="options hints">
                  <strong>试试这些需求</strong>
                  {(p.revision
                    ? [...suggestions, '保存通关进度和最高分']
                    : [
                        '做一款可收集星星的跳跃游戏',
                        '操控水母躲避海胆，保存收集物',
                        '设计一个逐关加难的翻牌记忆游戏',
                      ]
                  ).map((x) => (
                    <button
                      key={x}
                      onClick={() => {
                        choose(x)
                        setHint(false)
                      }}
                    >
                      {x}
                      <ArrowUpRight />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <SkillPicker
              value={s.selectedSkills}
              change={s.setSelectedSkills}
              disabled={s.busy || !!p.paused}
            />
            <div className="grow" />
            <ModelMenu s={s} paused={!!p.paused} />
            {p.aspectRatio && (
              <RatioPicker
                value={p.aspectRatio}
                onChange={s.chooseRatio}
                disabled={s.busy}
                locked={p.revision > 0}
              />
            )}
            {s.job ? (
              <button
                className="send"
                disabled={s.job.saving}
                onClick={s.stop}
                title={s.job.saving ? '正在保存' : '停止生成'}
              >
                {s.job.saving ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <Square size={14} fill="currentColor" />
                )}
              </button>
            ) : (
              <button
                className="send"
                onClick={s.submit}
                disabled={!s.prompt.trim() || s.busy || !s.boot?.model}
                title={s.boot?.model ? '发送需求' : '请先在服务端配置 DeepSeek'}
              >
                <ArrowUp size={20} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
        <div className="keyboard">
          <span>Enter 发送</span>
          <i /> Shift + Enter 换行
        </div>
      </div>
    </aside>
  )
}
