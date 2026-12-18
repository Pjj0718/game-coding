import { useEffect, useState } from 'react'
import { ArrowRight, Blocks, Check, ChevronRight, Plus, Settings2, Trash2 } from 'lucide-react'
import {
  conditionLimit,
  type Skill,
  type SkillChange,
  type SkillMode,
  type SkillSummary,
} from '../shared/skills'
import { SkillDialog, SkillIcon, useSkills } from './SkillUI'
import { api } from './http'

const modes = { auto: '自动', manual: '手动' } as const
const manualHelp = '在 Coding 页点击「Skill」选择，仅本次需求生效。'
const defaultHelp = '添加后默认自动触发，可在「我的 Skill」改为手动。'

function Trigger({
  mode,
  change,
  disabled,
}: {
  mode: SkillMode
  change: (m: SkillMode) => void
  disabled: boolean
}) {
  return (
    <div role="group" aria-label="触发方式" className="skill-modes">
      {(['auto', 'manual'] as const).map((key) => (
        <button
          key={key}
          disabled={disabled}
          aria-pressed={mode === key}
          onClick={() => {
            if (key !== mode) change(key)
          }}
        >
          {modes[key]}
        </button>
      ))}
    </div>
  )
}

type Change = (item: SkillSummary, cmd: SkillChange) => Promise<void>

function Detail({
  item,
  save,
  close,
  busy,
}: {
  item: SkillSummary
  save: Change
  close: () => void
  busy: boolean
}) {
  const [skill, setSkill] = useState<Skill>()
  const [mode, setMode] = useState(item.mode)
  const [condition, edit] = useState(item.condition)
  const [confirm, remove] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api<Skill>('/api/skills/' + item.id, undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setSkill(data)
        setMode(data.mode)
        edit(data.condition)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message)
      })
    return () => controller.abort()
  }, [item.id])
  async function submit(cmd: SkillChange) {
    if (!skill || busy) return
    fail('')
    try {
      await save(skill, cmd)
      close()
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <SkillDialog
      title={item.name}
      close={() => {
        if (!busy) close()
      }}
    >
      {skill ? (
        confirm ? (
          <>
            <p>从我的 Skill 移除「{skill.name}」？个人触发设置会一起删除，已生成的游戏不受影响。</p>
            <footer>
              <button className="skill-quiet" onClick={() => remove(false)} disabled={busy}>
                取消
              </button>
              <button className="skill-remove" disabled={busy} onClick={() => submit({ action: 'remove' })}>
                确认移除
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="skill-author">
              <SkillIcon id={skill.id} />
              <div>
                <strong>{skill.category}</strong>
                <span>{skill.author}</span>
              </div>
            </div>
            {skill.added && (
              <div className="skill-setting">
                <h3>触发方式</h3>
                <Trigger mode={mode} change={setMode} disabled={busy} />
              </div>
            )}
            {mode === 'auto' ? (
              <>
                <div className="skill-setting">
                  <h3>自动触发条件</h3>
                  {skill.added && (
                    <button
                      className="skill-link"
                      disabled={busy || condition === skill.defaultCondition}
                      onClick={() => edit(skill.defaultCondition)}
                    >
                      恢复默认
                    </button>
                  )}
                </div>
                {skill.added ? (
                  <>
                    <textarea
                      value={condition}
                      aria-label="自动触发条件"
                      rows={3}
                      maxLength={conditionLimit}
                      disabled={busy}
                      onChange={(e) => edit(e.target.value)}
                    />
                    <small>用一句话描述何时使用，Agent 会根据需求判断。</small>
                  </>
                ) : (
                  <p>{condition}</p>
                )}
              </>
            ) : (
              <p>{manualHelp}</p>
            )}
            <h3>文字指令</h3>
            <p className="skill-content">{skill.content}</p>
            {!skill.added && <small>{defaultHelp}</small>}
            <footer>
              {skill.added ? (
                <>
                  <button className="skill-danger" disabled={busy} onClick={() => remove(true)}>
                    <Trash2 />
                    移除
                  </button>
                  <button
                    className="skill-primary"
                    disabled={busy || (mode === 'auto' && !condition.trim())}
                    onClick={() =>
                      submit({
                        action: 'configure',
                        mode,
                        condition: condition.trim() || skill.defaultCondition,
                        revision: skill.revision,
                      })
                    }
                  >
                    保存设置
                  </button>
                </>
              ) : (
                <button
                  className="skill-primary"
                  disabled={busy}
                  onClick={() => submit({ action: 'add', revision: skill.revision })}
                >
                  <Plus />
                  添加到我的 Skill
                </button>
              )}
            </footer>
          </>
        )
      ) : (
        !error && <p>正在读取文字指令…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </SkillDialog>
  )
}

type Props = {
  mine: boolean
  query: string
  go: (page: 'skills' | 'my-skills') => void
  notify: (message: string) => void
}

export default function Skills({ mine, query, go, notify }: Props) {
  const { items, error, reload } = useSkills(mine)
  const [filter, select] = useState('全部')
  const [busy, pending] = useState('')
  const [detail, show] = useState<SkillSummary>()
  const options = mine ? Object.values(modes) : [...new Set(items?.map((s) => s.category))]
  const list = items?.filter(
    (s) =>
      (filter === '全部' || (mine ? modes[s.mode] : s.category) === filter) &&
      [s.name, s.description, s.category, s.author, s.condition].join(' ').toLowerCase().includes(query),
  )
  async function save(item: SkillSummary, cmd: SkillChange) {
    pending(item.id)
    try {
      await api('/api/skills/' + item.id, cmd)
      reload()
      notify(
        cmd.action === 'add'
          ? '已添加到我的 Skill，默认自动触发'
          : cmd.action === 'remove'
            ? '已从我的 Skill 移除'
            : '已保存「' + item.name + '」的触发设置',
      )
    } finally {
      pending('')
    }
  }
  return (
    <main className="skill-page">
      <div className="skill-wrap">
        <header className="skill-intro">
          <h1>{mine ? '我的 Skill' : 'Skill 广场'}</h1>
          <p>
            {mine
              ? '自动模式由 Agent 按条件触发，手动模式由你在发送需求前选用。'
              : '为游戏创作添加文字指令，Agent 会按需使用。'}
          </p>
          <img aria-hidden="true" src="/skill-sky.svg" alt="" />
        </header>
        {error ? (
          <div className="skill-empty" role="alert">
            {error}
            <button className="skill-link" onClick={reload}>
              重试
            </button>
          </div>
        ) : !items ? (
          <div className="skill-empty">正在加载 Skill…</div>
        ) : (
          <>
            <div className="skill-filters" aria-label="筛选 Skill">
              {['全部', ...options].map((value) => (
                <button key={value} aria-pressed={value === filter} onClick={() => select(value)}>
                  {value}
                </button>
              ))}
            </div>
            {!list?.length ? (
              <div className="skill-empty">
                <Blocks />
                <h2>{!items.length ? '还没有添加 Skill' : '没有匹配的 Skill'}</h2>
                {!items.length ? (
                  <>
                    <p>从广场添加感兴趣的 Skill，在这里设置触发方式。</p>
                    <button className="skill-primary" onClick={() => go('skills')}>
                      去 Skill 广场
                      <ArrowRight />
                    </button>
                  </>
                ) : (
                  <p>试试其他分类或关键词。</p>
                )}
              </div>
            ) : (
              <>
                <div className="skill-grid">
                  {list.map((item) => {
                    const update = (cmd: SkillChange) => save(item, cmd).catch((e) => notify(e.message))
                    return (
                      <article key={item.id} aria-label={item.name} className="skill-card">
                        <div className="skill-card-head">
                          <SkillIcon id={item.id} />
                          <div>
                            <h2>
                              <button onClick={() => show(item)}>{item.name}</button>
                            </h2>
                            <span>{item.category}</span>
                          </div>
                        </div>
                        <p>
                          {mine ? (item.mode === 'auto' ? item.condition : manualHelp) : item.description}
                        </p>
                        <footer>
                          {mine ? (
                            <>
                              <Trigger
                                mode={item.mode}
                                disabled={!!busy}
                                change={(mode) =>
                                  update({
                                    action: 'configure',
                                    mode,
                                    revision: item.revision,
                                    condition: item.condition,
                                  })
                                }
                              />
                              <button className="skill-link" onClick={() => show(item)}>
                                <Settings2 />
                                设置
                              </button>
                            </>
                          ) : (
                            <>
                              <button className="skill-link" onClick={() => show(item)}>
                                查看指令
                                <ChevronRight />
                              </button>
                              {item.added ? (
                                <button
                                  className="skill-added"
                                  title="管理触发设置"
                                  onClick={() => show(item)}
                                >
                                  <Check />
                                  已添加
                                </button>
                              ) : (
                                <button
                                  className="skill-add"
                                  disabled={!!busy}
                                  onClick={() => update({ action: 'add', revision: item.revision })}
                                >
                                  <Plus />
                                  添加
                                </button>
                              )}
                            </>
                          )}
                        </footer>
                      </article>
                    )
                  })}
                </div>
                <div className="skill-footnote">
                  {mine ? (
                    <button className="skill-link" onClick={() => go('skills')}>
                      去广场添加更多 Skill
                      <ArrowRight />
                    </button>
                  ) : (
                    <>
                      {defaultHelp}
                      <button className="skill-link" onClick={() => go('my-skills')}>
                        管理触发方式
                        <ArrowRight />
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
      {detail && <Detail item={detail} close={() => show(undefined)} save={save} busy={!!busy} />}
    </main>
  )
}
