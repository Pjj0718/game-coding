import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { SkillSummary } from '../shared/skills'
import { api } from './http'
import './skills.css'

export function useSkills(mine: boolean) {
  const [items, setItems] = useState<SkillSummary[]>()
  const [error, fail] = useState('')
  const [version, refresh] = useState(0)
  useEffect(() => {
    // Management opens in another tab so that a pending prompt stays intact.
    const sync = () => refresh((v) => v + 1)
    window.addEventListener('focus', sync)
    return () => window.removeEventListener('focus', sync)
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    fail('')
    api<SkillSummary[]>('/api/skills' + (mine ? '?scope=mine' : ''), undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setItems(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message)
      })
    return () => controller.abort()
  }, [mine, version])
  return { items, error, reload: () => refresh((v) => v + 1) }
}

export function SkillDialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      className="skill-dialog"
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === ref.current) close()
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div>
        <header>
          <h2 id={heading}>{title}</h2>
          <button onClick={close} aria-label="关闭 Skill 窗口" className="icon-button">
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}

// Small original sprites, drawn on a shared 16×16 grid.
const sprites: Record<string, [string, string, string]> = {
  'pixel-art': [
    '#bca2ff',
    'M4 2h2v2h4V2h2v2h-2v2h3v2h2v5h-2v-3h-1v3H4v-3H3v3H1V8h2V6h3V4H4zM4 13h2v2H3v-1h1zM10 13h2v1h1v1h-3z',
    'M5 8h2v2H5zm4 0h2v2H9z',
  ],
  'jump-feel': [
    '#67eac6',
    'M7 1h2v2h2v2h2v2h2v2h-4V7H9v5H7V7H5v2H1V7h2V5h2V3h2zM1 13h4v2H1zm10 0h4v2h-4z',
    'M3 10h2v2H3zm8 0h2v2h-2z',
  ],
  combo: [
    '#ffb862',
    'M8 1h5v2h-2v2H9v2h5v2h-2v2h-2v2H8v2H5v-2h1v-3H2V8h2V6h1V4h2V2h1z',
    'M8 4h1v2H8v1H6V6h1V5h1z',
  ],
  levels: ['#8bbcff', 'M2 13h4v-2h4V9h4v6H2zM3 1h2v1h4v1h4v5H9V7H5v4H3z', 'M5 3h3v1H5zm4 1h2v1H9z'],
  'save-progress': [
    '#ff8ea4',
    'M3 1h9v1h1v1h1v1h1v10h-1v1H2v-1H1V2h2z',
    'M4 1h7v5H4zm4 1v3h2V2zM4 9h8v5H4zm1 1v1h6v-1zm0 2v1h6v-1z',
  ],
  'game-audio': [
    '#e995ff',
    'M6 3h4V2h4V1h1v11h-1v1h-4v-1H9V9h1V8h3V6h-3v1H7v6H6v1H2v-1H1v-3h1V9h3V3z',
    'M3 10h2v1H3zm8-1h2v1h-2z',
  ],
}
export function SkillIcon({ id }: { id: string }) {
  const [color, glyph, detail] = sprites[id] ?? sprites['pixel-art']
  return (
    <span className="skill-icon" style={{ color, backgroundColor: color + '17' }} aria-hidden="true">
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <path d={glyph} fill="currentColor" />
        <path d={detail} fill="#211b36" fillRule="evenodd" />
      </svg>
    </span>
  )
}
