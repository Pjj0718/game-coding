import { useEffect, useMemo, useReducer } from 'react'
import type { Game, GameBuild } from '../shared/model'
import { api } from './http'
import { loadRuntime } from './compiler'
import { capturePoster } from './Poster'

const keyFor = (game: Game) => game.id + '/' + game.revision + '/' + game.published
async function fetchGame(id: string) {
  const [{ build, revision }, runtime] = await Promise.all([
    api<{ build: GameBuild; revision: number }>('/api/games/' + id + '/play'),
    loadRuntime(),
  ])
  return { bundle: { ...build, runtime }, revision }
}

// 先取代码，首帧单独排队。手机只允许一个离屏实例，滑动时保留仍在窗口内的任务。
const preloadOrder = [0, 1, 2, -1, 3, -2, 4, 5]
const codeLimit = 12
const codeLifetime = 60_000
const saveLifetime = 15_000
const mobileReleaseMs = 60
type Loaded = Awaited<ReturnType<typeof fetchGame>>
type Read = { value: Promise<unknown[]>; until: number }
type Entry = {
  game: Game
  task?: Promise<Loaded>
  loaded?: Loaded
  until: number
  src?: string
  capture?: AbortController
  failed?: boolean
  reads: Map<string, Read>
}

function createFeedArt(redraw: () => void) {
  const entries = new Map<string, Entry>()
  const slots = matchMedia('(max-width: 760px), (pointer: coarse)').matches ? 1 : 2
  let queue: Entry[] = []
  let capturing = 0

  function entryFor(game: Game) {
    const key = keyFor(game)
    let entry = entries.get(key)
    if (!entry) {
      entry = { game, reads: new Map(), until: 0 }
      entries.set(key, entry)
    }
    return entry
  }

  function read(game: Game, revision: number, collection: string) {
    const { reads } = entryFor(game)
    const key = revision + '/' + collection
    const cached = reads.get(key)
    if (cached && cached.until > performance.now()) return cached.value
    const value = api<unknown[]>('/api/games/' + game.id + '/data', {
      revision,
      request: { op: 'list', collection },
    })
    reads.set(key, { value, until: performance.now() + saveLifetime })
    value.catch(() => {
      if (reads.get(key)?.value === value) reads.delete(key)
    })
    return value
  }

  function discardPoster(entry: Entry) {
    entry.capture?.abort()
    entry.capture = undefined
    entry.src = undefined
    entry.failed = false
  }

  function releaseSlot() {
    capturing--
    captureNext()
  }

  function captureNext() {
    for (const entry of queue) {
      if (capturing >= slots) return
      if (!entry.loaded || entry.src || entry.capture || entry.failed) continue
      const { game, loaded } = entry
      const ctrl = new AbortController()
      entry.capture = ctrl
      capturing++
      capturePoster(loaded.bundle, game.id, game.aspectRatio, ctrl.signal, (collection) =>
        read(game, loaded.revision, collection),
      )
        .then((src) => {
          if (ctrl.signal.aborted) return
          entry.src = src
          redraw()
        })
        .catch(() => {
          if (!ctrl.signal.aborted) entry.failed = true
        })
        .finally(() => {
          if (entry.capture === ctrl) entry.capture = undefined
          // 移除节点后跨进程 iframe 仍可能尚未释放。手机上短暂让出主线程再创建下一张封面。
          if (slots === 1 && queue.length) window.setTimeout(releaseSlot, mobileReleaseMs)
          else releaseSlot()
        })
    }
  }

  function load(game: Game, retry = false) {
    const entry = entryFor(game)
    if (entry.task && (!entry.loaded || (!retry && entry.until > performance.now()))) return entry.task
    discardPoster(entry)
    entry.loaded = undefined
    const task = fetchGame(game.id)
    entry.task = task
    task.then(
      (loaded) => {
        entry.loaded = loaded
        entry.until = performance.now() + codeLifetime
        captureNext()
      },
      () => {
        entry.task = undefined
      },
    )
    return task
  }

  function saved(game: Game, revision: number, collection: string, rows: unknown[]) {
    const entry = entries.get(keyFor(game))
    if (!entry) return
    entry.reads.set(revision + '/' + collection, {
      value: Promise.resolve(rows),
      until: performance.now() + saveLifetime,
    })
    // 过关后只重拍这一款。不能让旧封面覆盖新存档，也无需重新下载代码。
    discardPoster(entry)
    captureNext()
  }

  function prepare(games: Game[]) {
    queue = games.map(entryFor)
    const keep = new Set(queue)
    for (const [key, entry] of entries) {
      if (keep.has(entry)) continue
      discardPoster(entry)
      entry.reads.clear()
      if (entries.size > codeLimit || !queue.length) entries.delete(key)
    }
    for (const entry of queue) {
      const key = keyFor(entry.game)
      entries.delete(key)
      entries.set(key, entry)
      void load(entry.game)
    }
    captureNext()
  }
  return { prepare, load, poster: (game: Game) => entries.get(keyFor(game))?.src, read, saved }
}

export function useFeedArt(playerId: string, feed: Game[], index: number) {
  const [, redraw] = useReducer((n) => n + 1, 0)
  const art = useMemo(() => createFeedArt(redraw), [playerId])
  const items = preloadOrder.map((offset) => feed[index + offset]).filter(Boolean)
  const visible = items.map(keyFor).join('|')
  useEffect(() => art.prepare(items), [art, visible])
  useEffect(() => () => art.prepare([]), [art])
  return art
}
export type FeedArt = ReturnType<typeof useFeedArt>
