import { useLayoutEffect, useRef } from 'react'
import { gameSizes, type AspectRatio } from '../shared/model'
import { mount, type ReadSave } from './sandbox'
import type { Bundle } from './compiler'

const sizeFor = (ratio: AspectRatio | null) => (ratio ? gameSizes[ratio] : { width: 400, height: 500 })

export function capturePoster(
  bundle: Bundle,
  id: string,
  ratio: AspectRatio | null,
  signal: AbortSignal,
  readSave?: ReadSave,
) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.title = '封面生成'
    frame.inert = true
    frame.setAttribute('aria-hidden', 'true')
    frame.className = 'gc-capture'
    const size = sizeFor(ratio)
    frame.width = String(size.width)
    frame.height = String(size.height)
    const finish = (svg?: string) => {
      signal.removeEventListener('abort', abort)
      dispose()
      frame.remove()
      if (svg) resolve('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
      else reject(new Error('首帧不可用'))
    }
    const abort = () => finish()
    const dispose = mount(frame, bundle, id, { ready: () => {}, error: abort, cover: finish, readSave })
    signal.addEventListener('abort', abort, { once: true })
    document.body.appendChild(frame)
  })
}

// 原视口中可能有画布、vh 和容器查询，在 img 保留原尺寸后整体缩放。
export function Poster({
  src,
  ratio,
  blur,
  onError,
}: {
  src: string
  ratio: AspectRatio | null
  blur?: boolean
  onError?: () => void
}) {
  const img = useRef<HTMLImageElement>(null)
  const { width, height } = sizeFor(ratio)
  useLayoutEffect(() => {
    const el = img.current!
    const scale = (w: number, h: number) => {
      const factor = blur ? Math.max(w / width, h / height) * 1.16 : Math.min(w / width, h / height)
      el.style.setProperty('--poster-scale', String(factor))
    }
    const parent = el.parentElement!
    scale(parent.clientWidth, parent.clientHeight)
    const observer = new ResizeObserver(([entry]) =>
      scale(entry.contentRect.width, entry.contentRect.height),
    )
    observer.observe(parent)
    return () => observer.disconnect()
  }, [width, height, blur])
  return (
    <img
      className={blur ? 'gc-image blurred' : 'gc-image'}
      width={width}
      height={height}
      ref={img}
      src={src}
      onError={onError}
      draggable={false}
      alt=""
    />
  )
}
