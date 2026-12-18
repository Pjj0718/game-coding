import { useId, useState } from 'react'
import { ChevronDown, CodeXml, Crown, Layers, Zap } from 'lucide-react'
import type { Studio } from './useStudio'

const modes = [
  { key: 'single', label: '单模型模式', icon: Zap },
  { key: 'mixed', label: '混合模型模式', icon: Layers },
] as const

function ModelField({
  label,
  model,
  icon: Icon,
}: {
  label: string
  model: string | null
  icon: typeof Zap
}) {
  return (
    <label className="model-field">
      <Icon aria-hidden="true" />
      <span>{label}</span>
      <select aria-label={label} disabled={!model}>
        <option value={model ?? ''}>{model ? 'DeepSeek Flash' : '未配置模型'}</option>
      </select>
      <ChevronDown aria-hidden="true" />
    </label>
  )
}

export function ModelMenu({ s, paused = false }: { s: Studio; paused?: boolean }) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const model = s.boot?.model ?? null
  const mixed = s.modelMode === 'mixed'
  const effort = s.boot?.reasoningEffort === 'high' ? '思考强度为 High。' : ''
  const notice = model ? '暂时只提供 DeepSeek 一个模型。' + effort : '未配置 DeepSeek，仍可手写代码。'
  const execution = mixed && model ? '当前按单模型运行。' : ''
  const name = !model ? '未配置模型' : mixed ? '混合模型模式' : 'DeepSeek Flash'
  const disabled = s.busy || paused
  return (
    <div
      className="model-chooser"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
          e.currentTarget.querySelector('button')?.focus()
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        className="model"
        type="button"
        aria-label={'选择模型，' + name}
        title={paused ? '继续任务将沿用原模型' : name + ' · ' + notice + execution}
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {mixed ? <Layers /> : <Zap />}
        <span>
          {!model ? (
            '未配置模型'
          ) : mixed ? (
            <>
              混合模型<span className="model-detail">模式</span>
            </>
          ) : (
            <>
              DeepSeek<span className="model-detail"> Flash</span>
            </>
          )}
        </span>
        <ChevronDown />
      </button>
      {open && !disabled && (
        <div className="model-panel" id={menuId}>
          <div className="model-modes" role="group" aria-label="模型模式">
            {modes.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-pressed={s.modelMode === key}
                onClick={() => s.setModelMode(key)}
              >
                <Icon aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          {mixed ? (
            <>
              <ModelField label="领导模型" model={model} icon={Crown} />
              <ModelField label="干活模型" model={model} icon={CodeXml} />
            </>
          ) : (
            <ModelField label="使用模型" model={model} icon={Zap} />
          )}
          <small>
            {notice}
            <span>{execution}</span>
          </small>
        </div>
      )}
    </div>
  )
}
