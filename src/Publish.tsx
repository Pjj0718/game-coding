import { useEffect, useState } from 'react'
import { Copy, ExternalLink, Rocket } from 'lucide-react'
import type { AspectRatio, Game, Release } from '../shared/model'
import { RatioOptions } from './RatioPicker'
import { api, endpoint } from './http'
import type { Studio } from './useStudio'

export const gameURL = (id: string) => location.origin + '/?game=' + encodeURIComponent(id)

export default function Publish({ s }: { s: Studio }) {
  const p = s.p!
  const [name, setName] = useState(p.name)
  const [description, setDescription] = useState('')
  const [legacyRatio, setLegacyRatio] = useState<AspectRatio | null>(null)
  const aspectRatio = p.aspectRatio ?? legacyRatio
  const [live, setLive] = useState<Release>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => {
    let active = true
    api<Game[]>('/api/games')
      .then((items) => {
        if (!active) return
        const item = items.find((g) => g.projectId === p.id)
        if (item) {
          setLive(item)
          setName(item.name)
          setDescription(item.description)
        }
        setBusy(false)
      })
      .catch((e) => setError(e.message))
    return () => {
      active = false
    }
  }, [p.id])
  async function change(remove = false) {
    setBusy(true)
    setError('')
    try {
      if (remove) {
        await api(endpoint(p.id) + '/unpublish', {})
        setLive((l) => l && { ...l, active: false })
        setDone(false)
        s.setToast('已下线，玩家存档已保留')
      } else {
        const item = await api<Release>(endpoint(p.id) + '/publish', {
          name,
          description,
          revision: p.revision,
          aspectRatio,
        })
        if (!p.aspectRatio) s.applyRatio(p.id, item.aspectRatio, p.updated)
        setLive(item)
        setName(item.name)
        setDone(true)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const reason = !p.revision
    ? '先在创作页做一款游戏，再来发布。'
    : s.dirty
      ? '请先保存代码修改。'
      : s.failure
        ? '请先修复预览错误。'
        : !s.ready
          ? '正在检查预览…'
          : !aspectRatio
            ? '请选择游戏的画面比例。'
            : ''
  return (
    <form
      className="publishing"
      onSubmit={(e) => {
        e.preventDefault()
        if (!reason && !busy && !done && name.trim()) void change()
      }}
    >
      {live?.active && (
        <div className="live-link">
          <strong>
            {done ? '发布成功 · ' : ''}v{live.revision} 已上线 · {live.aspectRatio}
          </strong>
          <a href={gameURL(live.id)} target="_blank" rel="noreferrer">
            打开游戏 <ExternalLink />
          </a>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard
                .writeText(gameURL(live.id))
                .then(() => s.setToast('链接已复制'))
                .catch(() => setError(gameURL(live.id)))
            }
          >
            <Copy />
            复制链接
          </button>
        </div>
      )}
      {!done && (
        <>
          <label>
            作品名称
            <input
              className="rename-field"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={50}
            />
          </label>
          <label>
            玩法简介
            <textarea
              placeholder="例如，左右移动接住掉落的星星"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={100}
            />
          </label>
          {!p.aspectRatio && (
            <>
              <p>首次发布后，游戏的画面比例将锁定。</p>
              <RatioOptions value={legacyRatio} onChange={setLegacyRatio} disabled={busy} />
            </>
          )}
          <p>
            本次发布 v{p.revision}，{p.agentDraft && '未提交的草稿不会发布，'}
            {aspectRatio && '画面比例 ' + aspectRatio + '，'}以「
            {s.boot?.player.nickname}
            」发布单人游戏，所有能访问本站的人都可以玩。每位玩家独立存档，试玩记录不会公开。
          </p>
          {reason && <p role="status">{reason}</p>}
        </>
      )}
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        {live?.active && (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm('下线后将停止游玩，存档会保留。确认下线？')) void change(true)
            }}
          >
            下线
          </button>
        )}
        <div className="grow" />
        {done ? (
          <button type="button" className="primary" onClick={() => s.home()}>
            返回首页
          </button>
        ) : (
          <button className="primary" disabled={!!reason || busy || !name.trim()}>
            <Rocket />
            {live?.active ? '更新发布' : '确认发布'}
          </button>
        )}
      </div>
    </form>
  )
}
