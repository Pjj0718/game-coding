import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { bindSwipe, type Gesture } from '../runtime/swipe'

type Motion = { direction: number; offset: number; settling: boolean }
const idle: Motion = { direction: 0, offset: 0, settling: false }
const slideMs = 230

export function useSwipe(
  key: string,
  enabled: boolean,
  canMove: (step: number) => boolean,
  change: (step: number) => void,
) {
  const surface = useRef<HTMLElement>(null)
  const [motion, move] = useState(idle)
  const direction = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const wheel = useRef({ at: -Infinity, dy: 0, committed: false })
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const changeRef = useRef(change)
  changeRef.current = change
  const canMoveRef = useRef(canMove)
  canMoveRef.current = canMove
  useLayoutEffect(() => {
    direction.current = 0
    move(idle)
    return () => {
      window.clearTimeout(timer.current)
      timer.current = undefined
    }
  }, [key, enabled])
  function settle(step: number) {
    if (!enabledRef.current || timer.current !== undefined) return
    if (step && !canMoveRef.current(step)) {
      direction.current = 0
      move(idle)
      changeRef.current(step)
      return
    }
    const dir = step || direction.current
    if (!dir) return
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : slideMs
    move({ direction: dir, offset: -step * 100, settling: true })
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      direction.current = 0
      move(idle)
      if (step) changeRef.current(step)
    }, duration)
  }
  const gesture: Gesture = (action, n = 0) => {
    if (!enabledRef.current || !Number.isFinite(n)) return
    if (action === 'wheel') {
      const now = performance.now(),
        w = wheel.current
      if (now - w.at > 170 || w.dy * n < 0) {
        w.dy = 0
        w.committed = false
      }
      w.at = now
      w.dy += n
      if (!w.committed && Math.abs(w.dy) >= 24) {
        w.committed = true
        settle(Math.sign(w.dy))
      }
      return
    }
    if (timer.current !== undefined) return
    if (action === 'drag') {
      const dir = -Math.sign(n) || direction.current
      if (!canMoveRef.current(dir)) {
        direction.current = 0
        move(idle)
        return
      }
      direction.current = dir
      move({ direction: dir, offset: n, settling: false })
    } else if (action === 'up' || action === 'next') settle(1)
    else if (action === 'down' || action === 'prev') settle(-1)
    else if (action === 'cancel') settle(0)
  }
  const handler = useRef(gesture)
  handler.current = gesture
  useEffect(() => {
    if (!enabled || !surface.current) return
    return bindSwipe(
      surface.current,
      () => enabledRef.current,
      (action, n) => handler.current(action, n),
    )
  }, [enabled])
  const shift = motion.settling ? motion.offset + '%' : 'clamp(-100%,' + motion.offset + 'px,100%)'
  const style = {
    transform: motion.direction ? 'translate3d(0,' + shift + ',0)' : undefined,
    transition: motion.settling ? 'transform ' + slideMs + 'ms cubic-bezier(.2,.72,.2,1)' : 'none',
  }
  return { surface, style, gesture, swap: settle, direction: motion.direction }
}
