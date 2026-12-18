import { useState } from 'react'
import { ArrowUpRight, Blocks, X } from 'lucide-react'
import type { SkillChoice } from '../shared/skills'
import { SkillDialog, SkillIcon, useSkills } from './SkillUI'

type Selection = { value: SkillChoice[]; change: (items: SkillChoice[]) => void }

export function SkillChips({ value, change }: Selection) {
  if (!value.length) return null
  return (
    <div className="skill-chips" aria-label="本次手动选用">
      {value.map((skill) => (
        <button
          key={skill.id}
          title={'取消选用' + skill.name}
          onClick={() => change(value.filter((s) => s.id !== skill.id))}
        >
          {skill.name}
          <X />
        </button>
      ))}
    </div>
  )
}

function Picker({ value, change, close }: Selection & { close: () => void }) {
  const { items, error, reload } = useSkills(true)
  const [ids, select] = useState(value.map((s) => s.id))
  const manual = items?.filter((s) => s.mode === 'manual') ?? []
  const automatic = items?.filter((s) => s.mode === 'auto') ?? []
  const picked = manual.filter((s) => ids.includes(s.id))
  return (
    <SkillDialog title="本次使用的 Skill" close={close}>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button className="skill-link" onClick={reload}>
            重试
          </button>
        </p>
      ) : !items ? (
        <p>正在读取我的 Skill…</p>
      ) : !items.length ? (
        <p>先从 Skill 广场添加文字指令，再到「我的 Skill」设置触发方式。</p>
      ) : (
        <>
          <h3>手动选用</h3>
          {manual.length ? (
            <>
              <small>勾选的指令仅用于本次需求。</small>
              <div className="skill-options">
                {manual.map((item) => (
                  <label key={item.id}>
                    <SkillIcon id={item.id} />
                    <span>
                      {item.name}
                      <small>{item.description}</small>
                    </span>
                    <input
                      type="checkbox"
                      aria-label={item.name}
                      checked={ids.includes(item.id)}
                      onChange={(e) =>
                        select(e.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))
                      }
                    />
                  </label>
                ))}
              </div>
            </>
          ) : (
            <p>目前没有手动 Skill，可在「我的 Skill」更改触发方式。</p>
          )}
          {automatic.length > 0 && (
            <>
              <h3>自动触发</h3>
              <small>Agent 会按需求匹配以下指令。</small>
              <ul className="skill-rules">
                {automatic.map((s) => (
                  <li key={s.id}>
                    <b>{s.name}</b>
                    {s.condition}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <footer>
        <a
          className="skill-link"
          href={items?.length ? '/?page=my-skills' : '/?page=skills'}
          target="_blank"
          rel="noopener noreferrer"
        >
          {items?.length ? '管理我的 Skill' : '去 Skill 广场'}
          <ArrowUpRight />
        </a>
        <button
          className="skill-primary"
          disabled={!!error || !items}
          onClick={() => {
            change(picked.map(({ id, name, revision }) => ({ id, name, revision })))
            close()
          }}
        >
          完成
        </button>
      </footer>
    </SkillDialog>
  )
}

export function SkillPicker({ disabled, ...selection }: Selection & { disabled: boolean }) {
  const [open, toggle] = useState(false)
  return (
    <>
      <button
        className="skill-picker"
        type="button"
        title="选择 Skill"
        aria-label="选择 Skill"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => toggle(true)}
      >
        <Blocks />
        Skill
      </button>
      {open && <Picker {...selection} close={() => toggle(false)} />}
    </>
  )
}
