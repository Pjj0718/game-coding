import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  Gamepad2,
  Blocks,
  UsersRound,
  UserRound,
  Plus,
  Heart,
  Star,
  Search,
  X,
  Share2,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  ChevronsUpDown,
  Maximize,
  Minimize,
  Compass,
  Check,
  PencilLine,
  ArrowUpRight,
} from 'lucide-react'
import { ratioValue, type Game } from '../shared/model'
import { useFeedArt } from './feedArt'
import { Poster } from './Poster'
import { api } from './http'
import type { Studio } from './useStudio'
import GamePlayer from './GamePlayer'
import Library, { Profile } from './Library'
import { gameURL } from './Publish'
import Pixel from './Pixel'
import { Loading } from './panels'
import { useSwipe } from './useSwipe'
import './home.css'
import Skills from './Skills'

type Page = 'games' | 'latest' | 'following' | 'mine' | 'skills' | 'my-skills'
function route() {
  const params = new URLSearchParams(location.search)
  const view = params.get('page')
  const page: Page =
    view === 'skills' ||
    view === 'my-skills' ||
    view === 'mine' ||
    view === 'following' ||
    view === 'latest'
      ? view
      : 'games'
  return { page, id: params.get('game') || '' }
}
function score(g: Game) {
  return (g.following ? 30 : 0) + (g.played ? 0 : 12) + Math.min(10, Math.log2(1 + g.likes) * 2)
}

// 以发布 ID 判重，保留第一次出现的位置。同名的不同作品仍可正常浏览。
function unseenGames(items: Game[], known?: Iterable<string>) {
  const seen = new Set(known)
  return items.filter((game) => {
    if (seen.has(game.id)) return false
    seen.add(game.id)
    return true
  })
}

function ZoomButton({ focus, toggle }: { focus: boolean; toggle: () => void }) {
  const tap = useRef<React.Touch | null>(null)
  function matches(t: React.Touch) {
    const start = tap.current
    return (
      start &&
      start.identifier === t.identifier &&
      Math.hypot(t.clientX - start.clientX, t.clientY - start.clientY) < 9
    )
  }
  return (
    <button
      className="gc-zoom"
      aria-label={focus ? '退出全屏' : '全屏'}
      onClick={toggle}
      onTouchStart={(e) => {
        tap.current = e.touches.length === 1 ? e.touches[0] : null
      }}
      onTouchMove={(e) => {
        if (!matches(e.changedTouches[0])) tap.current = null
      }}
      onTouchCancel={() => {
        tap.current = null
      }}
      onTouchEnd={(e) => {
        // 快速滑动后浏览器有时不合成 click。轻点在抬手时处理，阻止随后再切换一次。
        if (e.cancelable) e.preventDefault()
        if (!e.touches.length && matches(e.changedTouches[0])) toggle()
        tap.current = null
      }}
    >
      <i>{focus ? <Minimize /> : <Maximize />}</i>
      {focus ? '退出' : '全屏'}
    </button>
  )
}

function Ambience({ game, src }: { game: Game; src?: string }) {
  const [layers, show] = useState<{ id: string; src: string; ratio: Game['aspectRatio'] }[]>([])
  useEffect(() => {
    if (!src) {
      const timer = window.setTimeout(() => show([]), 800)
      return () => window.clearTimeout(timer)
    }
    const image = { id: game.id, src, ratio: game.aspectRatio }
    show((old) => [...old.filter((p) => p.id !== image.id).slice(-1), image])
    const timer = window.setTimeout(() => show([image]), 300)
    return () => window.clearTimeout(timer)
  }, [src, game.id, game.aspectRatio])
  return (
    <div className="gc-ambient" aria-hidden="true">
      {layers.map((image) => (
        <Poster key={image.id} src={image.src} ratio={image.ratio} blur />
      ))}
    </div>
  )
}

export default function Home({ s }: { s: Studio }) {
  const [games, setGames] = useState<Game[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [view, setView] = useState(route)
  const [focus, expand] = useState(false)
  const [profile, edit] = useState(false)
  const [search, setSearch] = useState('')
  const [copy, showCopy] = useState('')
  const [menu, setMenu] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef(new Set<string>())
  const { page, id } = view
  const player = s.boot!.player
  const query = search.trim().toLowerCase()
  const visible = games.filter((g) => g.active)
  const recent = visible
    .filter((g) => g.played)
    .sort((a, b) => Date.parse(b.played!) - Date.parse(a.played!))
  const recentOrNew = recent.length ? recent : visible.slice(0, 3)
  const feed = visible.filter(
    (g) => (page !== 'following' || g.following) && (g.name + ' ' + g.author).toLowerCase().includes(query),
  )
  // 在单次浏览期间保持队列稳定，避免互动导致当前作品跳动。
  const order = useRef(new Map<string, number>())
  if (page === 'games') feed.sort((a, b) => order.current.get(a.id)! - order.current.get(b.id)!)
  const index = Math.max(
    0,
    feed.findIndex((g) => g.id === id),
  )
  const current = feed[index]
  const mine = page === 'mine'
  const skills = page === 'skills' || page === 'my-skills'
  const inFeed = !mine && !skills
  function go(next: Page, game = '', replace = false, keepSearch = false) {
    const params = new URLSearchParams()
    if (next !== 'games') params.set('page', next)
    if (game) params.set('game', game)
    const url = '/' + (params.size ? '?' + params : '')
    if (url !== location.pathname + location.search)
      history[replace ? 'replaceState' : 'pushState'](null, '', url)
    setView({ page: next, id: game })
    if (!keepSearch) setSearch('')
    setMenu(false)
    expand(false)
  }
  useEffect(() => {
    let active = true
    setError('')
    setLoading(true)
    api<Game[]>('/api/games')
      .then((items) => {
        if (!active) return
        const data = unseenGames(items)
        order.current = new Map([...data].sort((a, b) => score(b) - score(a)).map((g, i) => [g.id, i]))
        setGames(data)
        const requested = route().id
        if (requested && !data.some((g) => g.id === requested && g.active)) {
          s.setToast('这款游戏已下线或不存在')
          go('games', '', true)
        }
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reload])
  useEffect(() => {
    const onBack = () => {
      setView(route())
      setSearch('')
      expand(false)
      setMenu(false)
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  const adjacent = (step: number) => feed[index + step]
  const hasNext = index + 1 < feed.length
  const hasPrevious = index > 0
  const {
    surface,
    style,
    gesture: swipe,
    swap,
    direction,
  } = useSwipe(
    page + '/' + query + '/' + current?.id,
    !loading && !error && !focus && inFeed && feed.length > 1 && !profile && !copy,
    (step) => !!adjacent(step),
    (step) => {
      const target = adjacent(step)
      if (target) go(page, target.id, true, true)
      else s.setToast(step > 0 ? '已经是最后一款游戏了' : '已经是第一款游戏了')
    },
  )
  const playing = inFeed && !loading && !error && current
  const art = useFeedArt(player.id, playing ? feed : [], index)
  const artwork = playing ? art.poster(playing) : undefined
  // 列表接口返回全部作品。还剩两款时补查新发布的作品，原有游戏的位置和互动状态都不变。
  const checkedTails = useRef(new Map<Page, string>())
  const tail = playing && !query && index > 0 && feed.length - index <= 3 ? feed.at(-1)?.id : undefined
  useEffect(() => {
    if (!tail || checkedTails.current.get(page) === tail) return
    const controller = new AbortController()
    api<Game[]>('/api/games', undefined, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        checkedTails.current.set(page, tail)
        const extra = unseenGames(
          items.filter((g) => g.active),
          order.current.keys(),
        )
        if (!extra.length) return
        for (const g of [...extra].sort((a, b) => score(b) - score(a))) {
          order.current.set(g.id, order.current.size)
        }
        setGames((old) => [...old, ...extra])
      })
      .catch(() => {
        // 预取失败时仍可浏览已有作品，再次进入末尾时重试。
      })
    return () => controller.abort()
  }, [page, tail])
  const keys = useEffectEvent((e: KeyboardEvent) => {
    if (profile || copy || document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') {
      expand(false)
      setSearch('')
      setMenu(false)
      input.current?.blur()
      return
    }
    if (((e.ctrlKey || e.metaKey) && e.key === 'k') || (e.key === '/' && e.target !== input.current)) {
      e.preventDefault()
      setMenu(true)
      setTimeout(() => input.current?.focus())
      return
    }
    if (e.target === input.current || e.defaultPrevented) return
    if (['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp'].includes(e.key)) {
      if (!inFeed) return
      e.preventDefault()
      if (!e.repeat) swap(e.key.endsWith('Up') ? -1 : 1)
    }
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => keys(e)
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  async function act(action: 'follow' | 'liked' | 'favorite' | 'played') {
    const g = current
    if (!g) return
    const lock = g.id + action
    if (pending.current.has(lock)) return
    pending.current.add(lock)
    const value = action === 'played' ? true : action === 'follow' ? !g.following : !g[action]
    try {
      await api('/api/games/' + g.id + '/activity', { action, value })
      setGames((all) =>
        all.map((item) => {
          if (action === 'follow' && g.authorId === item.authorId) return { ...item, following: value }
          if (item.id !== g.id) return item
          if (action === 'liked')
            return { ...item, liked: value, likes: Math.max(0, item.likes + (value ? 1 : -1)) }
          return action === 'favorite'
            ? { ...item, favorite: value }
            : { ...item, played: new Date().toISOString() }
        }),
      )
      if (action === 'follow' && !value && page === 'following') go('following', '', true)
      if (action === 'favorite') s.setToast(value ? '已添加到我的收藏' : '已取消收藏')
    } catch (e) {
      s.setToast((e as Error).message)
    } finally {
      pending.current.delete(lock)
    }
  }
  function gesture(v: string, amount?: number) {
    swipe(v, amount)
    if (v === 'escape') expand(false)
    if (v === 'played' && current) {
      if (!query && current.id !== id) {
        const params = new URLSearchParams(location.search)
        params.set('game', current.id)
        history.replaceState(null, '', '/?' + params)
        setView({ page, id: current.id })
      }
      void act('played')
    }
  }
  async function share() {
    const url = gameURL(current.id)
    try {
      await navigator.clipboard.writeText(url)
      s.setToast('游戏链接已复制')
    } catch {
      showCopy(url)
    }
  }
  const side = [
    ['games', '游戏', Gamepad2],
    ['following', '关注', UsersRound],
    ['skills', 'Skill 广场', Blocks],
    ['mine', '我的', UserRound],
  ] as const
  const zoom = <ZoomButton focus={focus} toggle={() => expand(!focus)} />
  return (
    <div className={'arcade' + (focus ? ' gc-focus' : '')}>
      <aside className="gc-sidebar">
        <button className="gc-brand" onClick={() => go('games')}>
          <img src="/game.svg" alt="" />
          game coding
        </button>
        <nav aria-label="主导航">
          {side.map(([path, label, Icon]) => (
            <button
              key={path}
              aria-current={
                (page === 'latest' ? 'games' : skills ? 'skills' : page) === path ? 'page' : undefined
              }
              onClick={() => go(path)}
            >
              <Icon />
              {label}
            </button>
          ))}
          <button
            className="gc-create"
            aria-label="创作游戏"
            title="新建项目"
            disabled={s.busy}
            onClick={() => s.make()}
          >
            <Plus />
            <span>创作游戏</span>
          </button>
        </nav>
        <div className="gc-mini-list">
          <h3>{recent.length ? '最近玩过' : '精选游戏'}</h3>
          {recentOrNew.slice(0, 4).map((g) => (
            <button key={g.id} onClick={() => go('games', g.id)}>
              <Pixel id={g.id} />
              <span>{g.name}</span>
            </button>
          ))}
        </div>
        <button className="gc-account" aria-label="个人资料" onClick={() => edit(true)}>
          <Pixel id={player.id} />
          <b>{player.nickname}</b>
          <ChevronsUpDown />
        </button>
      </aside>
      <div className="gc-main">
        {playing && <Ambience game={playing} src={artwork} />}
        {/* 手机按钮常驻滑动轨道外，避免 transform 改变 fixed 定位的参照物。 */}
        {playing && zoom}
        <header className={'gc-bar' + (menu ? ' searching' : '')}>
          <div className="gc-tabs">
            {skills ? (
              <>
                <button aria-pressed={page === 'skills'} onClick={() => go('skills')}>
                  发现 Skill
                </button>
                <button aria-pressed={page === 'my-skills'} onClick={() => go('my-skills')}>
                  我的 Skill
                </button>
              </>
            ) : mine ? (
              <h2>我的</h2>
            ) : page === 'following' ? (
              <h2>关注</h2>
            ) : (
              <>
                <button aria-pressed={page === 'games'} onClick={() => go('games')}>
                  推荐
                </button>
                <button aria-pressed={page === 'latest'} onClick={() => go('latest')}>
                  最新
                </button>
              </>
            )}
          </div>
          <div className="gc-search">
            <Search />
            <input
              ref={input}
              value={search}
              aria-label="搜索"
              placeholder={skills ? '搜索 Skill' : mine ? '搜索我的作品' : '搜索游戏或作者'}
              onChange={(e) => setSearch(e.target.value)}
            />
            {(search || menu) && (
              <button
                title="清空搜索"
                onClick={() => {
                  setSearch('')
                  setMenu(false)
                }}
              >
                <X />
              </button>
            )}
          </div>
          <button
            className="gc-mobile-search"
            aria-label="打开搜索"
            onClick={() => {
              setMenu(true)
              setTimeout(() => input.current?.focus())
            }}
          >
            <Search />
          </button>
        </header>
        {skills ? (
          <Skills key={page} mine={page === 'my-skills'} query={query} go={go} notify={s.setToast} />
        ) : loading ? (
          <Loading text="正在加载作品" />
        ) : error ? (
          <div className="gc-note">
            {error}
            <button onClick={() => setReload((n) => n + 1)}>重试</button>
          </div>
        ) : mine ? (
          <Library
            s={s}
            games={games}
            query={query}
            play={(i) => go('games', i)}
            profile={() => edit(true)}
            skills={() => go('my-skills')}
          />
        ) : !current ? (
          <section className="gc-note">
            <Compass />
            <h2>
              {query ? '没找到匹配的游戏' : page === 'following' ? '还没有关注的游戏作者' : '还没有游戏'}
            </h2>
            <p>
              {query
                ? '换个名称试试'
                : page === 'following'
                  ? '在游戏下方点击关注，就能在这里玩到他们的作品。'
                  : '试试创作自己的第一款小游戏。'}
            </p>
            <button onClick={() => go('games')}>
              去看推荐
              <ArrowUpRight />
            </button>
          </section>
        ) : (
          <main className="gc-stream" aria-label="单人游戏推荐流" ref={surface}>
            <div className="gc-track" style={style}>
              {(direction && adjacent(direction) ? [0, direction] : [0]).map((step) => {
                const item = adjacent(step)
                const size = ratioValue(item.aspectRatio)
                return (
                  <div
                    className="gc-screen"
                    key={item.id}
                    inert={!!step}
                    aria-hidden={!!step}
                    style={{ top: step * 100 + '%', '--ratio': size } as React.CSSProperties}
                  >
                    <div className="gc-theater">
                      <section className="gc-game">
                        <div className="gc-viewport">
                          <GamePlayer
                            game={item}
                            art={art}
                            focus={focus}
                            active={!step}
                            gesture={gesture}
                          />
                        </div>
                        <div className="gc-actions">
                          <button aria-label="喜欢" aria-pressed={item.liked} onClick={() => act('liked')}>
                            <i>
                              <Heart />
                            </i>
                            {item.likes || '喜欢'}
                          </button>
                          <button
                            aria-label="收藏"
                            aria-pressed={item.favorite}
                            onClick={() => act('favorite')}
                          >
                            <i>
                              <Star />
                            </i>
                            {item.favorite ? '已收藏' : '收藏'}
                          </button>
                          <button aria-label="分享" onClick={share}>
                            <i>
                              <Share2 />
                            </i>
                            分享
                          </button>
                          {zoom}
                        </div>
                      </section>
                      <footer className="gc-caption">
                        <div className="gc-by">
                          <Pixel id={item.authorId} />
                          <strong>{item.author}</strong>
                          {item.projectId ? (
                            <button onClick={() => s.pick(item.projectId!)} disabled={s.busy}>
                              <PencilLine />
                              编辑
                            </button>
                          ) : (
                            <button
                              className={item.following ? 'followed' : ''}
                              onClick={() => act('follow')}
                            >
                              {item.following ? <Check /> : <Plus />}
                              {item.following ? '已关注' : '关注'}
                            </button>
                          )}
                        </div>
                        <div className="gc-description">
                          <b>{item.name}</b>
                          <span title={item.description}>{item.description}</span>
                        </div>
                      </footer>
                    </div>
                  </div>
                )
              })}
            </div>
            {hasNext && ratioValue(current.aspectRatio) >= 0.75 && (
              <button className="gc-swipe" onClick={() => swap(1)}>
                <ChevronsUp />
                上滑切换游戏
              </button>
            )}
            {feed.length > 1 && (
              <div className="gc-switch">
                <button
                  disabled={!hasPrevious}
                  title="上一个游戏"
                  aria-label="上一个游戏"
                  onClick={() => swap(-1)}
                >
                  <ChevronUp />
                </button>
                <button
                  disabled={!hasNext}
                  title="下一个游戏"
                  aria-label="下一个游戏"
                  onClick={() => swap(1)}
                >
                  <ChevronDown />
                </button>
              </div>
            )}
          </main>
        )}
      </div>
      {s.toast && (
        <div className="toast" role="status">
          {s.toast}
        </div>
      )}
      {profile && (
        <Profile
          s={s}
          close={() => edit(false)}
          renamed={(name) =>
            setGames((g) =>
              g.map((item) => (item.authorId === player.id ? { ...item, author: name } : item)),
            )
          }
        />
      )}
      {copy && (
        <dialog
          className="modal"
          ref={(el) => {
            if (el && !el.open) el.showModal()
          }}
          onCancel={() => showCopy('')}
        >
          <div className="modal-body">
            <h2>分享游戏</h2>
            <input readOnly className="rename-field" value={copy} onFocus={(e) => e.target.select()} />
            <button onClick={() => showCopy('')}>关闭</button>
          </div>
        </dialog>
      )}
    </div>
  )
}
