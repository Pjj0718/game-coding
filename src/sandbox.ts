import bridge from '../runtime/bridge.js?raw'
import swipes from '../runtime/swipe.js?raw'
import type { Gesture } from '../runtime/swipe'
import { dataSchema, gameSizes, type AspectRatio, type Mutation, type Row } from '../shared/model'
import type { Bundle } from './compiler'
import { api, endpoint } from './http'
import { communityRequest } from '../shared/community'
import { practiceCommunity } from '../shared/practice'

const frameShell = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';connect-src 'none';img-src data: blob:;font-src data:;base-uri 'none';form-action 'none';object-src 'none';frame-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;color:#242733;font:14px system-ui,'Microsoft YaHei',sans-serif}button,input,select,textarea{font:inherit}button{cursor:pointer}svg{flex-shrink:0}::-webkit-scrollbar{width:6px;height:6px}::-webkit-scrollbar-thumb{background:#82959948;border-radius:10px}</style>
<style>html[data-feed],html[data-feed] body{touch-action:none;user-select:none;overscroll-behavior:none}</style>
<body><div id="root"></div><script type="module">${swipes}
${bridge}</script></body></html>`

export type ReadSave = (collection: string) => Promise<unknown[]>
type Options = {
  trial?: boolean
  temporary?: boolean
  cover?: (svg?: string) => void
  readSave?: ReadSave
  ready: () => void
  error: (s: string) => void
  onData?: () => void
  game?: {
    revision: number
    saved: (collection: string, rows: unknown[]) => void
    gesture: Gesture
    active: () => boolean
    connect: (focus: (v: boolean) => void) => void
  }
}
// 历史试玩只读一次当前项目的数据。旧版代码的增删改留在该预览内，退出即丢弃。
function temporaryStore(id: string) {
  let snapshot: Promise<Row[]> | undefined
  return async ({ collection, op, id: rowId, body }: Mutation) => {
    const rows = await (snapshot ??= api<Row[]>(endpoint(id) + '/records'))
    if (op === 'add') {
      if (rows.length >= 1000) throw Error('当前数据空间最多保存 1000 条记录')
      rows.unshift({ id: crypto.randomUUID(), collection, body: body!, created: new Date().toISOString() })
    } else if (op !== 'list') {
      const i = rows.findIndex((r) => r.collection === collection && r.id === rowId)
      if (i < 0) throw Error('记录已被移除，请刷新后重试')
      if (op === 'remove') rows.splice(i, 1)
      else rows[i].body = { ...rows[i].body, ...body }
    }
    return rows.filter((r) => r.collection === collection).map((r) => ({ ...r.body, id: r.id }))
  }
}

export function mount(frame: HTMLIFrameElement, bundle: Bundle, id: string, opts: Options) {
  const temporary = opts.temporary ? temporaryStore(id) : undefined
  const practice = !opts.game && bundle.community ? practiceCommunity(bundle.community) : undefined
  const channel = new MessageChannel()
  const port = channel.port1
  let active = true,
    started = false,
    ready = false,
    calls = 0
  const timer = setTimeout(
    () => opts.error('启动超时，请检查页面渲染或数据加载。'),
    opts.cover ? 3500 : 12000,
  )
  const reset = setInterval(() => {
    calls = 0
  }, 10000)
  function release(e: PointerEvent) {
    if (!e.isTrusted || !opts.game?.active()) return
    port.postMessage({
      type: 'swipe-end',
      pointerId: e.pointerId,
      screenY: e.screenY,
      time: performance.timeOrigin + e.timeStamp,
      cancelled: e.type === 'pointercancel',
    })
  }
  if (opts.game) {
    frame.addEventListener('pointerup', release)
    frame.addEventListener('pointercancel', release)
  }
  port.onmessage = async ({ data: msg }) => {
    if (!active || !msg) return
    if (msg.type === 'listening') {
      port.postMessage({ type: 'mount', playing: !!opts.game, cover: !!opts.cover, ...bundle })
      opts.game?.connect((value) => port.postMessage({ type: 'focus-mode', value }))
    }
    if (msg.type === 'gesture' && opts.game?.active()) opts.game.gesture(msg.action, msg.amount)
    if (msg.type === 'cover' && opts.cover) {
      opts.cover(typeof msg.svg === 'string' && msg.svg.length < 1500000 ? msg.svg : undefined)
      return
    }
    if (msg.type === 'ready') {
      clearTimeout(timer)
      ready = true
      opts.ready()
    }
    if (msg.type === 'error') {
      clearTimeout(timer)
      opts.error(String(msg.error).slice(0, 1000))
    }
    if (msg.type === 'db' || msg.type === 'community') {
      try {
        if (++calls > 60) throw Error('数据请求过于频繁')
        if (msg.type === 'community') {
          if (!bundle.community) throw Error('请先在 platform.json 声明排行榜或公共统计')
          const request = communityRequest.parse(msg.payload)
          if (request.op !== 'read') {
            if (opts.trial || opts.cover) throw Error('不能在启动时开局或提交成绩')
            if (opts.game && !opts.game.active()) throw Error('游戏尚未切换完成')
          }
          // 由父页决定作品与发布版本。所有编辑器预览和封面都使用独立的内存数据。
          const rows = opts.game
            ? await api('/api/games/' + id + '/community', { revision: opts.game.revision, request })
            : practice!(request)
          if (active) port.postMessage({ type: 'db-result', id: msg.id, rows })
          return
        }
        const payload = dataSchema.parse(msg.payload)
        if (temporary) {
          const rows = await temporary(payload)
          if (active) port.postMessage({ type: 'db-result', id: msg.id, rows })
          return
        }
        if (opts.game && !opts.game.active() && payload.op !== 'list') throw Error('游戏尚未切换完成')
        // 推荐流仅可读取当前玩家的存档。作品库封面不接入数据，取图操作永不写入。
        if (opts.cover) {
          const rows = payload.op === 'list' && opts.readSave ? await opts.readSave(payload.collection) : []
          if (active) port.postMessage({ type: 'db-result', id: msg.id, rows })
          return
        }
        if (opts.trial && payload.op !== 'list')
          throw Error('应用应在用户操作后写入数据，不能在启动时写入。')
        const rows =
          opts.trial && opts.readSave
            ? await opts.readSave(payload.collection)
            : opts.game
              ? payload.op === 'list' && !ready && opts.readSave
                ? await opts.readSave(payload.collection)
                : await api<unknown[]>('/api/games/' + id + '/data', {
                    revision: opts.game.revision,
                    request: payload,
                  })
              : await api<unknown[]>(endpoint(id) + '/data', payload)
        // 保存返回时玩家可能已划走，仍需让这一款游戏的旧首帧失效。
        if (opts.game && payload.op !== 'list') opts.game.saved(payload.collection, rows)
        if (!active) return
        port.postMessage({ type: 'db-result', id: msg.id, rows })
        if (payload.op !== 'list') opts.onData?.()
      } catch (e) {
        // Hook 会捕获读取错误以便玩家重试。预检仍要将配置缺失或启动写入反馈给 Agent。
        if (active && opts.trial && msg.type === 'community') {
          opts.error((e as Error).message.slice(0, 300))
          return
        }
        if (active && opts.cover) {
          opts.error('无法读取首帧数据')
          return
        }
        if (active)
          port.postMessage({ type: 'db-result', id: msg.id, error: (e as Error).message.slice(0, 300) })
      }
    }
  }
  frame.setAttribute('sandbox', opts.game || opts.cover ? 'allow-scripts' : 'allow-scripts allow-forms')
  frame.referrerPolicy = 'no-referrer'
  frame.onload = () => {
    if (started) {
      opts.error('预览中禁止跳转到外部页面')
      return
    }
    started = true
    frame.contentWindow?.postMessage('forma-init', '*', [channel.port2])
  }
  frame.srcdoc = frameShell
  return () => {
    active = false
    clearTimeout(timer)
    clearInterval(reset)
    frame.removeEventListener('pointerup', release)
    frame.removeEventListener('pointercancel', release)
    frame.onload = null
    port.close()
  }
}

export function probe(
  bundle: Bundle,
  id: string,
  signal: AbortSignal,
  ratio: AspectRatio | null,
  background?: { readSave: ReadSave },
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const frame = document.createElement('iframe')
    frame.title = '预检'
    const { width, height } = ratio ? gameSizes[ratio] : { width: 960, height: 700 }
    // 后台页面只展示待检游戏，保持在视口内，确保跨进程 iframe 在首帧就有正确尺寸。
    frame.style.cssText = `position:fixed;top:0;left:0;border:0;width:${width}px;height:${height}px;pointer-events:none`
    if (!background) frame.style.left = '-3600px'
    const done = (message?: string) => {
      signal.removeEventListener('abort', stop)
      dispose()
      frame.remove()
      if (message) reject(new Error(message))
      else resolve()
    }
    const stop = () => done('已取消')
    const dispose = mount(frame, bundle, id, {
      trial: true,
      readSave: background?.readSave,
      ready: () => done(),
      error: done,
    })
    signal.addEventListener('abort', stop, { once: true })
    document.body.append(frame)
  })
}
