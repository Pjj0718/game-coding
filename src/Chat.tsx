import { useMemo, useRef, useState, useEffect, useLayoutEffect, type KeyboardEvent } from 'react'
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
import { maxVersionActions, type TaskReply } from '../shared/model'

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

function OperationHistory({ actions, label = '操作记录' }: { actions: string[]; label?: string }) {
  const [open, setOpen] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const el = list.current
    if (!open || !el) return
    // 仅在展开时定位到最新记录，后续更新不要打断用户向上翻阅。
    el.scrollTop = el.scrollHeight
    const card = el.closest('.paused-task')
    const thread = el.closest('.thread')
    const target = card && thread && card.clientHeight <= thread.clientHeight ? card : el
    target.scrollIntoView({ block: 'nearest' })
  }, [open])
  if (!actions.length) return null
  return (
    <details className="pause-steps" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {label} · {actions.length === maxVersionActions ? '最近 ' : ''}
        {actions.length} 步
      </summary>
      {open && (
        <ol ref={list}>
          {actions.map((action, index) => (
            <li key={index}>{action}</li>
          ))}
        </ol>
      )}
    </details>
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
  const versions = useMemo(() => new Map(p.versions.map((v) => [v.revision, v])), [p.versions])
  const stopped = useMemo(() => new Map(p.stopped?.map((task) => [task.id, task])), [p.stopped])
  const v = versions.get(p.revision)
  const background = s.backgroundProject
  const changedPaths = Object.keys(p.agentDraft?.changes ?? {})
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
  }, [p.revision, p.conversation.length, s.job?.label, p.paused, s.error, chat])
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
  const currentVersion = (
    <div className="artifact">
      <div className="artifact-head">
        <div className="artifact-icon">
          <Layers size={18} />
        </div>
        <div className="grow">
          <strong>{p.name}</strong>
          <small>
            {example ? '示例项目' : '当前版本'} · v{p.revision}
          </small>
        </div>
        <button className="icon-button" title="查看代码" onClick={() => bits({ tab: 'code', chat: false })}>
          <FileCode2 />
        </button>
      </div>
      <div className="artifact-bottom">
        <button className="file-link" aria-expanded={filesOpen} onClick={() => setFilesOpen(!filesOpen)}>
          <FolderOpen />
          {Object.keys(p.files).length} 个文件{filesOpen ? <ChevronDown /> : <ChevronRight />}
        </button>
        <span className={'status ' + (s.failure ? 'bad' : s.ready ? 'good' : '')}>
          {s.failure ? <CircleAlert /> : s.ready ? <Check /> : <LoaderCircle className="spin" />}
          {s.failure ? '预览异常' : s.ready ? '预览运行中' : '预览启动中'}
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
  )
  return (
    <aside className="chat" id="agent-chat" aria-label="编程智能体对话">
      <div className="chat-heading">
        <MessageSquareText size={17} />
        <span>智能体对话</span>
      </div>
      <div className="thread" ref={container}>
        {!p.conversation.length && !s.job && !p.paused && !s.interrupted && (
          <div className="intro">
            <Identity />
            <p>可以先聊聊游戏创意，也可以直接告诉我想做什么样的单人游戏。</p>
            <small>可在输入框下方调整画面比例，首版保存后锁定。</small>
          </div>
        )}
        {p.conversation.map((entry) => {
          if (entry.kind === 'stopped') {
            const item = stopped.get(entry.id)
            if (!item) return null
            return (
              <div className="turn stopped" key={'stop-' + item.id}>
                <Messages request={item.request} replies={item.replies} />
                <Identity label="已停止" />
                <OperationHistory actions={item.actions} />
                <button
                  className="history-link"
                  disabled={s.busy || !!s.prompt.trim()}
                  onClick={() => choose(item.replies.at(-1)?.answer ?? item.request)}
                >
                  填回输入框 <ArrowUpRight />
                </button>
              </div>
            )
          }
          if (entry.kind !== 'version')
            return (
              <div className="turn answer" key={'answer-' + entry.id}>
                <Messages request={entry.request} replies={entry.replies} />
                <Identity label={entry.kind === 'analysis' ? '只读分析' : '对话'} />
                <p>{entry.answer}</p>
                <OperationHistory actions={entry.actions} />
              </div>
            )
          const item = versions.get(entry.revision)
          if (!item) return null
          const latest = item.revision === p.revision
          const expanded = open === item.revision
          return (
            <div className="turn" key={item.revision}>
              {item.mode !== 'restore' && <Messages request={item.request} replies={item.replies} />}
              <Identity
                label={
                  {
                    example: '内置示例',
                    manual: '手动编辑',
                    model: '',
                    restore: '历史副本',
                    local: '历史模板',
                  }[item.mode]
                }
              />
              <p>
                {item.mode === 'restore'
                  ? item.request.replace(/^恢复至 v(\d+)$/, '这份源码复制自 v$1。')
                  : item.summary}
              </p>
              {item.actions.length > 0 && (
                <>
                  <button
                    className="activity"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? undefined : item.revision)}
                  >
                    <Check />
                    {item.actions.length === maxVersionActions ? '最近' : '已完成'} {item.actions.length} 步
                    {expanded ? <ChevronDown /> : <ChevronRight />}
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
              {latest && currentVersion}
              {!latest && (
                <button className="history-link" onClick={() => s.previewVersion(item.revision)}>
                  <Clock3 />
                  预览 v{item.revision}
                  <ChevronRight />
                </button>
              )}
            </div>
          )
        })}
        {s.job && (
          <div className="turn running">
            <Messages request={s.job.label} replies={s.job.replies} />
            <Identity
              label={
                s.job.saving
                  ? '保存中'
                  : s.job.phase === 'analysis'
                    ? '只读分析中'
                    : s.job.runId && s.job.phase === 'decide'
                      ? '理解需求中'
                      : s.job.runId
                        ? s.job.usage
                          ? `AI 执行中 · 第 ${s.job.usage.rounds} 轮`
                          : 'AI 执行中'
                        : '处理中'
              }
            />
            <ul className="steps">
              <li>
                <LoaderCircle className="spin" aria-hidden="true" />
                <span role="status" title={s.job.progress}>
                  {s.job.progress}
                </span>
              </li>
            </ul>
            <OperationHistory actions={s.job.actions} />
          </div>
        )}
        {s.interrupted && !p.paused && !s.job && (
          <div className="turn">
            <Messages request={s.interrupted.request} replies={s.interrupted.replies} />
            <Identity label="任务未完成" />
            <div className="paused-task">
              <p>未收到任务结果。已保留输入和最近操作，未自动重发。</p>
              <OperationHistory actions={s.interrupted.actions} />
              <button className="outline small" onClick={s.dismissInterrupted}>
                收起记录
              </button>
            </div>
          </div>
        )}
        {p.paused && !s.job && (
          <div className="turn">
            <Messages request={p.paused.request} replies={p.paused.replies} />
            <Identity label={p.paused.reason === 'ask' ? '等待补充' : '已暂停'} />
            <div className="paused-task" role="status">
              <p>{p.paused.message}</p>
              <OperationHistory actions={p.paused.recentSteps ?? []} label="查看暂停前的操作" />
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
                {s.boot?.continuous ? '，继续后沿用当前草稿。' : '，继续后重新计算本段预算。'}
              </small>
              <div>
                {p.paused.reason !== 'ask' && (
                  <button className="primary small" disabled={s.busy || !!background} onClick={s.submit}>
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
        {p.agentDraft && !s.job && !p.paused && (
          <button
            className="background-task draft-status"
            title={
              p.revision
                ? '继续对话会沿用草稿，预览和发布仍使用正式版本'
                : '继续对话会沿用草稿，检查通过后才能预览'
            }
            onClick={() =>
              bits({
                tab: 'code',
                path: changedPaths.find((path) => path in s.files) ?? 'App.tsx',
                chat: false,
                expanded: false,
              })
            }
          >
            <FileCode2 size={14} />
            <span>
              {changedPaths.length
                ? '已保留草稿 · ' + changedPaths.length + ' 个文件变更'
                : '已保留任务上下文'}
            </span>
            查看代码 <ArrowUpRight size={14} />
          </button>
        )}
        {background && (
          <button
            className="background-task"
            title={'每次只能运行 1 个任务，点击查看「' + background.name + '」的进度'}
            onClick={() => s.pick(background.id)}
            disabled={s.navigationLocked}
          >
            <LoaderCircle className="spin" size={14} />
            <span>{background.name}</span>
            正在后台生成
            <strong className="task-capacity" aria-label="并发任务已满，已用 1 个，共 1 个">
              1/1
            </strong>
            <ArrowUpRight size={14} />
          </button>
        )}
        <div className="composer">
          {!s.busy && !p.paused && <SkillChips value={s.selectedSkills} change={s.setSelectedSkills} />}
          <textarea
            ref={box}
            maxLength={4000}
            value={s.prompt}
            onChange={(e) => s.setPrompt(e.target.value)}
            onKeyDown={key}
            disabled={!!s.job && !s.job.runId}
            placeholder={
              s.job
                ? s.job.runId
                  ? '可以先写下一条，任务结束后再发送…'
                  : '正在生成，请稍候…'
                : p.paused
                  ? '补充要求后发送，继续当前任务…'
                  : p.agentDraft
                    ? '接着讨论，或继续修改草稿…'
                    : p.revision
                      ? '提问、分析项目，或描述想做的改动…'
                      : '聊聊创意，或描述想做的游戏…'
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
                className={background ? 'send at-capacity' : 'send'}
                onClick={s.submit}
                disabled={!s.prompt.trim() || s.busy || !!background || !s.boot?.model}
                title={
                  background
                    ? '后台任务结束后可发送'
                    : s.boot?.model
                      ? '发送需求'
                      : '请先在服务端配置 DeepSeek'
                }
              >
                <ArrowUp size={20} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
        <div className="keyboard">
          <span>
            {s.job?.runId ? '任务结束后可发送' : background ? '后台任务结束后可发送' : 'Enter 发送'}
          </span>
          <i /> Shift + Enter 换行
        </div>
      </div>
    </aside>
  )
}
