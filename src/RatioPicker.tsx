import { useState } from 'react'
import { ChevronDown, LockKeyhole } from 'lucide-react'
import { aspectRatioSchema, ratioValue, type AspectRatio } from '../shared/model'

function Shape({ ratio, size }: { ratio: AspectRatio; size: number }) {
  const value = ratioValue(ratio)
  return (
    <i
      aria-hidden="true"
      style={{ aspectRatio: value, ...(value > 1 ? { width: size } : { height: size }) }}
    />
  )
}

type Selection = {
  value: AspectRatio | null
  onChange: (ratio: AspectRatio) => void
  disabled?: boolean
}

export function RatioOptions({ value, onChange, disabled }: Selection) {
  return (
    <div className="ratio-options" role="group" aria-label="游戏画面比例">
      {aspectRatioSchema.options.map((ratio) => (
        <button
          type="button"
          key={ratio}
          aria-label={ratio}
          aria-pressed={value === ratio}
          disabled={disabled}
          onClick={() => onChange(ratio)}
        >
          <span>
            <Shape ratio={ratio} size={30} />
          </span>
          <b>{ratio}</b>
          <small>{ratioValue(ratio) > 1 ? '横屏' : '竖屏'}</small>
        </button>
      ))}
    </div>
  )
}

export function RatioPicker({
  value,
  onChange,
  disabled,
  locked,
}: Selection & { value: AspectRatio; locked?: boolean }) {
  const [open, setOpen] = useState(false)
  if (locked)
    return (
      <span
        className="ratio-locked"
        role="img"
        title="首个版本已保存，画面比例已锁定"
        aria-label={'画面比例 ' + value + '，已锁定'}
      >
        <LockKeyhole aria-hidden="true" />
        {value}
      </span>
    )
  return (
    <div
      className="ratio-chooser"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
          e.currentTarget.querySelector('button')?.focus()
        }
      }}
    >
      <button
        className="ratio-trigger"
        type="button"
        aria-label="画面比例"
        aria-description={'当前 ' + value + '，首版保存后锁定'}
        title="画面比例，首版保存后锁定"
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Shape ratio={value} size={15} />
        {value}
        <ChevronDown />
      </button>
      {open && !disabled && (
        <div className="ratio-popover">
          <strong>画面比例</strong>
          <small>首版保存后锁定</small>
          <RatioOptions
            value={value}
            onChange={(ratio) => {
              setOpen(false)
              onChange(ratio)
            }}
          />
        </div>
      )}
    </div>
  )
}
