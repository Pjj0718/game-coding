import { useState, useEffect, useCallback, useSyncExternalStore } from 'react'
import type { CommunitySnapshot, CommunityRequest, Settlement } from '../shared/community'

type Item = { id: string; [key: string]: any }
export function useRecords<T extends Item = Item>(collection: string) {
  const [rows, setRows] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const act = useCallback(
    async (op: string, id?: string, body?: object) => {
      try {
        const result = await (window as any).__records({ collection, op, id, body })
        setRows(result)
        setError('')
        return result as T[]
      } catch (e) {
        setError((e as Error).message)
        throw e
      } finally {
        setLoading(false)
      }
    },
    [collection],
  )
  useEffect(() => {
    void act('list')
  }, [act])
  return {
    rows,
    loading,
    error,
    add: (body: object) => act('add', undefined, body),
    remove: (id: string) => act('remove', id),
    update: (id: string, body: object) => act('update', id, body),
    refresh: () => act('list'),
  }
}

// 同一个游戏画面中的榜单和公共统计共用一次读取。顺序处理刷新和结算，旧响应不能覆盖新成绩。
type View = { data?: CommunitySnapshot; error: string }
let view: View = { error: '' }
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const getView = () => view
function publish(next: View) {
  view = next
  listeners.forEach((fn) => fn())
}
type Channel = { __community: (r: CommunityRequest) => Promise<CommunitySnapshot | { roundId: string }> }
const request = (payload: CommunityRequest) => (window as unknown as Channel).__community(payload)
let queued: Promise<void> = Promise.resolve()
function readOrFinish(payload: Exclude<CommunityRequest, { op: 'start' }>) {
  const next = queued.then(async () => {
    try {
      const data = await request(payload)
      if (!('boards' in data)) throw Error('排行榜响应无效')
      publish({ data, error: '' })
      return data
    } catch (e) {
      publish({ ...view, error: (e as Error).message })
      throw e
    }
  })
  queued = next.then(
    () => {},
    () => {},
  )
  return next
}
let reading: Promise<CommunitySnapshot> | undefined
function refresh() {
  return (reading ??= readOrFinish({ op: 'read' }).finally(() => {
    reading = undefined
  }))
}
export async function startRound() {
  const data = await request({ op: 'start' })
  if (!('roundId' in data)) throw Error('开局失败')
  return data.roundId
}
export function finishRound(roundId: string, { scores, stats }: Pick<Settlement, 'scores' | 'stats'>) {
  return readOrFinish({ op: 'finish', roundId, scores, stats })
}
function useCommunity() {
  const { data, error } = useSyncExternalStore(subscribe, getView)
  useEffect(() => {
    if (!view.data && !view.error) void refresh().catch(() => {})
  }, [])
  return {
    data,
    loading: !data && !error,
    error,
    refresh,
    preview: data?.preview ?? true,
    season: data?.season,
  }
}
export function useStats() {
  const { data, ...state } = useCommunity()
  return { ...state, totals: data?.totals ?? {} }
}
export function useLeaderboard(name: string) {
  const { data, ...state } = useCommunity()
  const board = data && Object.hasOwn(data.boards, name) ? data.boards[name] : undefined
  const submitScore = useCallback(
    ({ roundId, score, stats }: { roundId: string; score: number; stats?: Settlement['stats'] }) =>
      finishRound(roundId, { scores: { [name]: score }, stats }),
    [name],
  )
  return {
    ...state,
    submitScore,
    error: state.error || (data && !board ? '未声明榜单 ' + name : ''),
    rankings: board?.rankings ?? [],
    myRank: board?.myRank ?? null,
    myScore: board?.myScore ?? null,
    totalPlayers: board?.totalPlayers ?? 0,
  }
}
