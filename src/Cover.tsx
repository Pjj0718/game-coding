import { useEffect, useRef, useState } from 'react'
import { CodeXml } from 'lucide-react'
import type { Files, ProjectRef } from '../shared/model'
import { api, endpoint } from './http'
import { compile } from './compiler'
import { capturePoster, Poster } from './Poster'
import Pixel from './Pixel'

// 在列表可见时逐个取首帧。只在当前标签页内短暂复用同版本的封面。
const covers = new Map<string, string>()
let queue = Promise.resolve()

async function capture(project: ProjectRef, signal: AbortSignal) {
  const files = await api<Files>(endpoint(project.id) + '/version/' + project.revision, undefined, signal)
  signal.throwIfAborted()
  const bundle = await compile(files)
  return capturePoster(bundle, project.id, project.aspectRatio, signal)
}

export default function Cover({ project }: { project: ProjectRef }) {
  const key = project.id + '/' + project.revision + '/' + project.aspectRatio
  const box = useRef<HTMLSpanElement>(null)
  const [src, setSrc] = useState(covers.get(key))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (src || !project.revision) return
    const ctrl = new AbortController()
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      queue = queue
        .then(async () => {
          if (ctrl.signal.aborted) return
          const url = covers.get(key) ?? (await capture(project, ctrl.signal))
          if (ctrl.signal.aborted) return
          if (covers.size >= 20) covers.delete(covers.keys().next().value!)
          covers.set(key, url)
          setSrc(url)
        })
        .catch(() => {
          /* 保留像素封面，源码有误时仍然可以进入编辑器。 */
        })
    })
    observer.observe(box.current!)
    return () => {
      observer.disconnect()
      ctrl.abort()
    }
  }, [key, project, src])
  const hue = Number.parseInt(project.id.slice(0, 4), 16) % 360
  return (
    <span className="gc-poster" ref={box} style={{ '--hue': hue } as React.CSSProperties}>
      {src && !failed ? (
        <>
          {project.aspectRatio && <Poster src={src} ratio={project.aspectRatio} blur />}
          <Poster src={src} ratio={project.aspectRatio} onError={() => setFailed(true)} />
        </>
      ) : project.revision ? (
        <Pixel id={project.id} />
      ) : (
        <CodeXml />
      )}
    </span>
  )
}
