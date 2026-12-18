import { useEffect, useRef, useState } from 'react'
import type { Game } from '../shared/model'
import { mount } from './sandbox'
import type { FeedArt } from './feedArt'
import { Poster } from './Poster'
import { Loading } from './panels'
import type { Gesture } from '../runtime/swipe'

export default function GamePlayer({
  game,
  art,
  focus,
  gesture,
  active,
}: {
  game: Game
  art: FeedArt
  focus: boolean
  gesture: Gesture
  active: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const id = game.id
  const poster = art.poster(game)
  const hooks = useRef({ gesture, focus, active })
  hooks.current = { gesture, focus, active }
  const sync = useRef<(flag: boolean) => void>(() => {})
  const [error, fail] = useState('')
  const [ready, setReady] = useState(false)
  const [retry, refresh] = useState(0)
  useEffect(() => {
    sync.current(focus)
  }, [focus])
  useEffect(() => {
    let active = true,
      dispose: (() => void) | undefined
    setReady(false)
    fail('')
    art
      .load(game, retry > 0)
      .then(({ bundle, revision }) => {
        if (!active) return
        dispose = mount(frame.current!, bundle, id, {
          ready: () => setReady(true),
          error: fail,
          readSave: (collection) => art.read(game, revision, collection),
          game: {
            revision,
            saved: (collection, rows) => art.saved(game, revision, collection, rows),
            gesture: (v, amount) => hooks.current.gesture(v, amount),
            active: () => hooks.current.active,
            connect: (fn) => {
              sync.current = fn
              fn(hooks.current.focus)
            },
          },
        })
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [art, id, game.published, game.revision, retry])
  return (
    <div className={'gc-player' + (ready ? ' ready' : '')}>
      {(!ready || error) && poster && <Poster src={poster} ratio={game.aspectRatio} />}
      {!error && (
        <iframe
          key={retry}
          ref={frame}
          title={active ? '单人游戏' : '相邻游戏'}
          sandbox="allow-scripts"
          allow="autoplay 'none'"
        />
      )}
      {(!ready || error) && (
        <div className={'gc-loading' + (error ? ' failed' : '')}>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <button onClick={() => refresh((n) => n + 1)}>重新加载</button>
            </>
          ) : active && !poster ? (
            <Loading text="正在加载游戏" />
          ) : null}
        </div>
      )}
    </div>
  )
}
