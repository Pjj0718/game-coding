// 推荐流和沙箱共用这一套手势判定。画面会跟着指针移动，因此用屏幕坐标计算距离。
export function bindSwipe(surface, enabled, send, hostPort) {
  let start = null,
    suppress = false
  const listeners = new AbortController()
  const on = (type, handler) =>
    surface.addEventListener(type, handler, { capture: true, signal: listeners.signal })
  function cancel() {
    if (start?.vertical) send('cancel')
    start = null
  }
  on('pointerdown', (e) => {
    if (!e.isTrusted) return
    suppress = false
    if (!e.isPrimary || e.button !== 0) {
      cancel()
      return
    }
    if (!enabled()) {
      send('played')
      return
    }
    if (e.target.closest('input,textarea,select,[contenteditable]')) return
    start = { id: e.pointerId, x: e.screenX, y: e.screenY, t: e.timeStamp, vertical: false }
    // 在原目标上捕获，拖出游戏边界仍能松手，正常点击依旧交给按钮。
    e.target.setPointerCapture(e.pointerId)
  })
  function move(e) {
    if (!start || e.pointerId !== start.id) return
    if (!enabled()) {
      cancel()
      return
    }
    const dx = e.screenX - start.x,
      dy = e.screenY - start.y
    if (!start.vertical) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return
      if (Math.abs(dy) < Math.abs(dx) * 1.25) {
        start = null
        send('played')
        return
      }
      start.vertical = true
    }
    e.preventDefault()
    send('drag', dy)
  }
  on('pointermove', move)
  function finish(pointerId, screenY, timeStamp) {
    if (!start || pointerId !== start.id) return
    const { vertical, y, t } = start
    start = null
    if (!vertical) {
      send('played')
      return
    }
    suppress = true
    const dy = screenY - y
    const flick = timeStamp - t < 240 && Math.abs(dy) >= 34
    if (flick || Math.abs(dy) >= Math.min(92, surface.clientHeight * 0.16)) send(dy < 0 ? 'up' : 'down')
    else send('cancel')
  }
  on('pointerup', (e) => {
    move(e)
    finish(e.pointerId, e.screenY, e.timeStamp)
  })
  // 移动中的 iframe 可能丢失最后一次抬手。只接续本游戏已经开始的同一根指针。
  hostPort?.addEventListener(
    'message',
    ({ data }) => {
      if (data?.type !== 'swipe-end' || !start?.vertical || data.pointerId !== start.id) return
      if (data.cancelled || !enabled()) cancel()
      else finish(data.pointerId, data.screenY, data.time - performance.timeOrigin)
    },
    { signal: listeners.signal },
  )
  on('pointercancel', cancel)
  on('lostpointercapture', (e) => {
    if (e.pointerId === start?.id) cancel()
  })
  on('click', (e) => {
    if (!suppress || e.detail === 0) return
    e.preventDefault()
    e.stopImmediatePropagation()
    suppress = false
  })
  on('wheel', (e) => {
    if (!enabled() || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    send('wheel', e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? surface.clientHeight : 1))
  })
  return () => listeners.abort()
}
