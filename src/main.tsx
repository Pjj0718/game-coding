import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ratioValue } from '../shared/model'
import {
  Gamepad2,
  ChevronDown,
  CloudCheck,
  CodeXml,
  Database,
  Download,
  Eye,
  History,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Monitor,
  PauseCircle,
  Rocket,
  RefreshCw,
  Smartphone,
  MessageSquare,
  Sparkles,
  CircleAlert,
} from 'lucide-react'
import { useStudio, useView } from './useStudio'
import { Chat } from './Chat'
import Modal from './Modal'
import { CodePanel, DataPanel, HistoryPreview, Loading, Preview } from './panels'
import './style.css'
import Home from './Home'

const minChatWidth = 310

function StudioApp() {
  const s = useStudio()
  const { p, boot } = s
  const view = useView()
  const { tab, modal, phone, expanded, chat, path, bits } = view
  const [viewport, setViewport] = useState(window.innerWidth)
  const mobile = viewport <= 760
  const showChatOnly = mobile && chat && !expanded
  const [width, setWidth] = useState<number>()
  const maxChatWidth = Math.floor(viewport * 0.49)
  const initialWidth = viewport <= 1050 ? 321 : Math.max(354, Math.min(500, Math.round(viewport * 0.305)))
  const chatWidth = Math.min(maxChatWidth, width ?? initialWidth)
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal && !document.querySelector('dialog[open]'))
        bits({ expanded: false, chat: false })
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [modal, bits])
  useEffect(() => {
    document.title = p ? p.name + ' · game coding' : 'game coding · 发现小游戏'
  }, [p?.name])
  if (!p && boot && !s.error) return <Home s={s} />
  if (!p || !boot)
    return (
      <div className="splash">
        <img src="/game.svg" width="47" alt="game coding" />
        {s.error ? (
          <>
            <p>{s.error}</p>
            <button className="primary" onClick={() => s.load()}>
              重试
            </button>
          </>
        ) : (
          <Loading text="正在打开工作台" />
        )}
      </div>
    )
  const tabs = [
    { id: 'preview', label: '预览', icon: Eye },
    { id: 'code', label: '代码', icon: CodeXml },
    { id: 'data', label: '数据', icon: Database },
  ] as const
  const resizeChat = (x: number) => setWidth(Math.max(minChatWidth, Math.min(maxChatWidth, Math.round(x))))
  function focusChat() {
    bits({ chat: true, expanded: false })
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
  }
  return (
    <div
      className={`studio ${expanded ? 'expanded' : ''} ${showChatOnly ? 'chat-open' : ''}`}
      style={{ '--side': chatWidth + 'px' } as React.CSSProperties}
    >
      <header className="top">
        <button
          className="wordmark"
          aria-label="返回首页"
          title="返回首页"
          disabled={s.navigationLocked}
          onClick={s.home}
        >
          <img src="/game.svg" alt="" />
          <span>game coding</span>
        </button>
        <span className="slash">/</span>
        <button
          className="project-name"
          title="切换和管理项目"
          disabled={s.navigationLocked}
          onClick={() => bits({ modal: 'projects' })}
        >
          <span>{p.name}</span>
          <ChevronDown />
        </button>
        <span className="saved">
          {s.job?.runId ? (
            <>
              <LoaderCircle className="spin" />
              AI 执行中
            </>
          ) : s.dirty ? (
            <>
              <i />
              未保存
            </>
          ) : p.paused ? (
            <>
              <PauseCircle />
              {p.paused.reason === 'ask' ? '等待补充' : 'AI 已暂停'}
            </>
          ) : s.interrupted ? (
            <>
              <CircleAlert />
              任务未完成
            </>
          ) : p.agentDraft ? (
            <>
              <CloudCheck />
              草稿已保存
            </>
          ) : (
            <>
              <CloudCheck />
              {p.revision ? 'v' + p.revision + ' · 已保存' : '已保存'}
            </>
          )}
        </span>
        <div className="grow" />
        <button
          className="top-action"
          disabled={s.busy || !p.revision}
          onClick={() => bits({ modal: 'history' })}
          title="版本历史"
        >
          <History />
          <span>版本历史</span>
        </button>
        <button
          className="top-action"
          disabled={s.busy || !p.revision || s.dirty}
          onClick={() =>
            import('./export').then((m) => m.download(p)).catch(() => s.setToast('导出失败，请重试'))
          }
          title="下载源码"
        >
          <Download />
          <span>下载源码</span>
        </button>
        <button
          className="primary create publish-action"
          title="发布游戏"
          onClick={() => bits({ modal: 'publish' })}
          disabled={s.busy}
        >
          <Rocket />
          <span>发布</span>
        </button>
      </header>
      <main className="main">
        <Chat s={s} key={p.id} />
        <div
          className="resize"
          role="separator"
          aria-label="调整对话区宽度"
          aria-orientation="vertical"
          aria-controls="agent-chat"
          aria-valuemin={minChatWidth}
          aria-valuemax={maxChatWidth}
          aria-valuenow={chatWidth}
          tabIndex={0}
          title="拖动调整宽度，双击恢复"
          onKeyDown={(e) => {
            if (e.key === 'Enter') setWidth(undefined)
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              resizeChat(chatWidth + (e.key === 'ArrowLeft' ? -20 : 20))
            }
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeChat(e.clientX)
          }}
          onDoubleClick={() => setWidth(undefined)}
        />
        <section className="stage" aria-label="应用工作区">
          <div className="toolbar">
            <div className="tabs" role="group" aria-label="切换视图">
              {mobile && !expanded && (
                <button
                  className={'mobile-chat' + (showChatOnly ? ' active' : '')}
                  aria-pressed={showChatOnly}
                  onClick={() => bits({ chat: true })}
                >
                  <MessageSquare />
                  对话
                </button>
              )}
              {tabs.map((t) => (
                <button
                  key={t.id}
                  className={!showChatOnly && t.id === tab ? 'active' : ''}
                  aria-pressed={!showChatOnly && t.id === tab}
                  onClick={() => bits({ tab: t.id, chat: false })}
                >
                  <t.icon />
                  {t.label}
                  {t.id === 'code' && s.dirty && <i />}
                </button>
              ))}
            </div>
            <div className="grow" />
            {!p.aspectRatio && !showChatOnly && tab === 'preview' && (
              <div className="devices" role="group" aria-label="预览尺寸">
                <button
                  className={'icon-button ' + (!phone ? 'selected' : '')}
                  title="桌面视图"
                  aria-pressed={!phone}
                  onClick={() => bits({ phone: false })}
                >
                  <Monitor />
                </button>
                <button
                  className={'icon-button ' + (phone ? 'selected' : '')}
                  title="手机视图"
                  aria-pressed={phone}
                  onClick={() => bits({ phone: true })}
                >
                  <Smartphone />
                </button>
              </div>
            )}
            {!showChatOnly && tab !== 'code' && (
              <button
                className="icon-button"
                title="刷新"
                disabled={s.busy || !p.revision}
                onClick={s.refresh}
              >
                <RefreshCw />
              </button>
            )}
            {!showChatOnly && (
              <button
                className="icon-button"
                title={expanded ? '退出全屏' : '全屏'}
                onClick={() => bits({ expanded: !expanded })}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </button>
            )}
          </div>
          <div className={'preview-area' + (tab !== 'preview' || showChatOnly ? ' hidden' : '')}>
            {s.previewRevision && (
              <div className="history-preview">
                <span>
                  <History />
                  正在预览 v{s.previewRevision}
                </span>
                <small>试玩数据不会保存</small>
                <button className="outline small" onClick={() => s.previewVersion(p.revision)}>
                  返回最新版 v{p.revision}
                </button>
              </div>
            )}
            <div
              className={
                'preview ' +
                (p.aspectRatio && (s.bundle || s.previewRevision) ? 'framed ' : '') +
                (phone && !mobile ? 'phone ' : '')
              }
              style={
                p.aspectRatio
                  ? ({ '--ratio': ratioValue(p.aspectRatio) } as React.CSSProperties)
                  : undefined
              }
            >
              {s.previewRevision ? (
                <HistoryPreview
                  key={p.id + '-' + s.previewRevision + '-' + s.reload}
                  id={p.id}
                  revision={s.previewRevision}
                />
              ) : (
                <>
                  {s.bundle && (
                    <Preview
                      key={p.id + '-' + p.revision + '-' + s.reload}
                      bundle={s.bundle}
                      id={p.id}
                      ready={s.onReady}
                      fail={s.fail}
                      onData={s.data}
                    />
                  )}
                  {s.failure ? (
                    <div className="overlay">
                      <CircleAlert />
                      <b>预览没有正常运行</b>
                      <pre>{s.failure}</pre>
                      <button
                        className="outline"
                        onClick={() => {
                          s.setPrompt('修复这个运行错误，保留其他功能。\n' + s.failure)
                          focusChat()
                        }}
                      >
                        让 game coding 修复
                      </button>
                    </div>
                  ) : !p.revision ? (
                    <div className="empty preview-empty">
                      <div className="empty-icon">
                        <Gamepad2 />
                      </div>
                      <h2>
                        {s.job
                          ? s.job.phase === 'decide'
                            ? '正在思考'
                            : s.job.phase === 'analysis'
                              ? '只读分析中'
                              : '正在构建游戏'
                          : s.dirty
                            ? '准备预览'
                            : p.paused
                              ? '任务已暂停'
                              : p.agentDraft
                                ? '工作草稿已保留'
                                : '游戏预览'}
                      </h2>
                      <p role="status">
                        {s.job
                          ? s.job.progress
                          : s.dirty
                            ? '保存代码后即可在这里试玩。'
                            : p.paused
                              ? '请在对话中继续任务，检查通过后即可预览。'
                              : p.agentDraft
                                ? '可以继续对话或查看代码，通过检查并保存后即可试玩。'
                                : '描述玩法，或切换到代码开始编写。'}
                      </p>
                      {!s.job && (
                        <button
                          className="outline"
                          onClick={s.dirty ? () => bits({ tab: 'code' }) : focusChat}
                        >
                          {s.dirty ? (
                            <>
                              <CodeXml />
                              返回代码
                            </>
                          ) : (
                            <>
                              <Sparkles />
                              {p.paused || p.agentDraft ? '回到对话' : '描述游戏'}
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  ) : (
                    !s.ready && (
                      <div className="overlay">
                        <Loading text="正在准备预览" />
                      </div>
                    )
                  )}
                </>
              )}
            </div>
          </div>
          {tab === 'data' && <DataPanel key={p.id} id={p.id} epoch={s.dataEpoch} store={boot.store} />}
          <CodePanel
            visible={tab === 'code' && !showChatOnly}
            key={p.id + '-' + s.editorKey + '-' + p.revision + '-' + (p.agentDraft?.id ?? '')}
            p={p}
            files={s.files}
            current={path}
            select={(path) => bits({ path })}
            change={s.edit}
            run={s.save}
            reset={s.reset}
            dirty={s.dirty}
            busy={s.busy}
            error={s.error}
          />
        </section>
      </main>
      {modal && <Modal s={s} key={modal} />}
      {s.toast && !modal && (
        <div className="toast" role="status">
          {s.toast}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<StudioApp />)
