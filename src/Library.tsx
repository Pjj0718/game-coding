import { useState } from 'react'
import { Check, ChevronRight, FolderOpen, PencilLine, Plus, Star, History, Layers } from 'lucide-react'
import type { Game } from '../shared/model'
import type { Studio } from './useStudio'
import Pixel from './Pixel'
import Cover from './Cover'
import { api } from './http'
export function Profile({
  s,
  close,
  renamed,
}: {
  s: Studio
  close: () => void
  renamed: (n: string) => void
}) {
  const profile = s.boot!.player
  const [name, change] = useState(profile.nickname)
  const [error, fail] = useState('')
  return (
    <dialog
      className="modal player-profile"
      ref={(el) => {
        if (el && !el.open) el.showModal()
      }}
      onCancel={close}
    >
      <form
        className="modal-body"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            const player = await api<typeof profile>('/api/profile', { nickname: name.trim() })
            s.setPlayer(player)
            renamed(player.nickname)
            close()
          } catch (e) {
            fail((e as Error).message)
          }
        }}
      >
        <h2>个人资料</h2>
        <label>
          公开昵称
          <input
            autoFocus
            className="rename-field"
            name="nickname"
            value={name}
            maxLength={18}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <p>作品和存档跟随当前浏览器的访客身份。清除站点数据会失去访问权限。</p>
        {error && <p role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={!name.trim()}>
            保存
          </button>
        </div>
      </form>
    </dialog>
  )
}
export default function Library({
  s,
  games,
  play,
  profile,
  skills,
  query,
}: {
  s: Studio
  games: Game[]
  play: (id: string) => void
  profile: () => void
  skills: () => void
  query: string
}) {
  const [tab, choose] = useState(0)
  const { projects, player, runningProjectId } = s.boot!
  const filter = (name: string) => name.toLowerCase().includes(query.toLowerCase().trim())
  const items = games.filter(
    (g) => g.active && (tab === 1 ? g.favorite : !!g.played) && filter(g.name + ' ' + g.author),
  )
  if (tab === 2) items.sort((a, b) => Date.parse(b.played!) - Date.parse(a.played!))
  const mine = projects.filter((p) => filter(p.name))
  return (
    <article className="gc-library">
      <div className="gc-user">
        <Pixel id={player.id} />
        <div>
          <h1>{player.nickname}</h1>
          <div className="gc-profile-links">
            <button onClick={profile}>
              编辑资料
              <ChevronRight />
            </button>
            <button onClick={skills}>
              我的 Skill
              <ChevronRight />
            </button>
          </div>
        </div>
      </div>
      <div className="gc-tabs">
        {['我的作品', '我的收藏', '最近玩过'].map((label, i) => {
          const Icon = [Layers, Star, History][i]
          return (
            <button key={label} aria-pressed={tab === i} onClick={() => choose(i)}>
              <Icon />
              {label}
            </button>
          )
        })}
      </div>
      {tab === 0 ? (
        <div className="gc-grid">
          {!query && (
            <button className="gc-add" disabled={s.busy} onClick={() => s.make()}>
              <Plus />
              新建游戏
            </button>
          )}
          {mine.map((p) => {
            const game = games.find((g) => g.projectId === p.id)
            return (
              <div className="gc-work gc-project" key={p.id}>
                <button
                  type="button"
                  className="gc-cover"
                  aria-label={'打开作品「' + p.name + '」'}
                  disabled={s.busy}
                  onClick={() => s.pick(p.id)}
                >
                  <Cover key={p.id + '/' + p.revision + '/' + p.aspectRatio} project={p} />
                  <span className="gc-cover-cta">
                    <PencilLine />
                    编辑和试玩
                  </span>
                </button>
                <button className="gc-work-name" disabled={s.busy} onClick={() => s.pick(p.id)}>
                  <strong>{p.name}</strong>
                  <small className={'gc-badge' + (game?.active ? ' gc-live' : '')}>
                    {p.id === runningProjectId ? (
                      'AI 执行中'
                    ) : game?.active ? (
                      <>
                        <Check />
                        {p.revision === game.revision && p.aspectRatio === game.aspectRatio
                          ? '已发布'
                          : '有更新'}
                      </>
                    ) : game ? (
                      '已下线'
                    ) : (
                      '草稿'
                    )}
                  </small>
                  <small className="gc-work-version">
                    {p.revision ? 'v' + p.revision : p.hasConversation ? '已有对话' : '空白项目'} ·{' '}
                    {new Date(p.updated).toLocaleDateString('zh-CN')} 更新
                  </small>
                </button>
                <footer>
                  {game?.active && <button onClick={() => play(game.id)}>游玩</button>}
                  <button onClick={() => s.pick(p.id)} disabled={s.busy}>
                    <PencilLine />
                    编辑
                  </button>
                </footer>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="gc-grid">
          {items.map((g) => (
            <button className="gc-work gc-replay" key={g.id} onClick={() => play(g.id)}>
              <Pixel id={g.id} />
              <h3>{g.name}</h3>
              <small>@{g.author}</small>
            </button>
          ))}
        </div>
      )}
      {!(tab === 0 ? mine.length : items.length) && (query || tab !== 0) && (
        <div className="gc-note">
          <FolderOpen />
          {query ? '没找到匹配的作品' : tab === 1 ? '还没有收藏的游戏' : '还没有游玩记录'}
        </div>
      )}
    </article>
  )
}
