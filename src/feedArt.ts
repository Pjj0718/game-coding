import { useEffect, useRef, useState } from 'react'
import type { Game, GameBuild } from '../shared/model'
import { api } from './http'
import { loadRuntime } from './compiler'
import { capturePoster } from './Poster'

const keyFor = (game: Game) => game.id + '/' + game.published
async function fetchGame(id: string) {
  const [{ build, revision }, runtime] = await Promise.all([
    api<{ build: GameBuild; revision: number }>('/api/games/' + id + '/play'),
    loadRuntime(),
  ])
  return { bundle: { ...build, runtime }, revision }
}

// 请求进行中可共享编译结果。真正进入游戏时仍由服务端检查发布状态。
const pending = new Map<string, ReturnType<typeof fetchGame>>()
export function loadGame(game: Game) {
  const key = keyFor(game)
  const task = pending.get(key) ?? fetchGame(game.id).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}

// 只有当前标签页内的当前游戏及相邻两款可以复用启动数据。用户主动刷新仍读服务端。
const reuseMs = 15_000
type Read = { value: Promise<unknown[]>; until: number }
type Entry = { src?: string; reads: Map<string, Read> }
export function useFeedArt(playerId: string, current?: Game, next?: Game, previous?: Game) {
  const entries = useRef(new Map<string, Entry>())
  const [, refresh] = useState(0)
  const [changes, changed] = useState(0)
  const items = [current, next, previous].filter((g): g is Game => !!g)
  const key = (game: Game) => playerId + '/' + keyFor(game)
  const visible = items.map(key).join('|')

  function entryFor(game: Game) {
    const k = key(game)
    let entry = entries.current.get(k)
    if (!entry) {
      entry = { reads: new Map() }
      entries.current.set(k, entry)
    }
    return entry
  }

  function read(game: Game, revision: number, collection: string) {
    const { reads } = entryFor(game)
    const k = revision + '/' + collection
    const cached = reads.get(k)
    if (cached && cached.until > performance.now()) return cached.value
    const value = api<unknown[]>('/api/games/' + game.id + '/data', {
      revision,
      request: { op: 'list', collection },
    })
    reads.set(k, { value, until: performance.now() + reuseMs })
    value.catch(() => {
      if (reads.get(k)?.value === value) reads.delete(k)
    })
    return value
  }

  function saved(game: Game, revision: number, collection: string, rows: unknown[]) {
    const k = key(game)
    const entry = entries.current.get(k)
    if (!entry) return
    // 写接口返回这一集合的最新内容，直接复用，丢弃仍在生成的旧图。
    entry.reads.set(revision + '/' + collection, {
      value: Promise.resolve(rows),
      until: performance.now() + reuseMs,
    })
    entries.current.set(k, { reads: entry.reads })
    changed((n) => n + 1)
  }

  useEffect(() => {
    const keep = new Set(items.map(key))
    for (const k of entries.current.keys()) if (!keep.has(k)) entries.current.delete(k)
    const ctrl = new AbortController()
    const { signal } = ctrl
    async function prepare(game: Game) {
      const entry = entryFor(game)
      if (entry.src) return
      try {
        const { bundle, revision } = await loadGame(game)
        if (signal.aborted) return
        const src = await capturePoster(bundle, game.id, game.aspectRatio, signal, (collection) =>
          read(game, revision, collection),
        )
        if (signal.aborted || entry !== entries.current.get(key(game))) return
        entry.src = src
        refresh((n) => n + 1)
      } catch {
        // 存档不可用时保留过渡背景，避免渲染一个错误的新手关卡。
      }
    }
    for (const game of items) void prepare(game)
    return () => ctrl.abort()
  }, [visible, changes])
  return { poster: (game: Game) => entries.current.get(key(game))?.src, read, saved }
}
export type FeedArt = ReturnType<typeof useFeedArt>
