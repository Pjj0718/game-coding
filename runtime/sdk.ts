import { useState, useEffect, useCallback } from 'react'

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
