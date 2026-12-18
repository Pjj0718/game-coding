;(function () {
  function start(event) {
    if (event.source !== parent || event.data !== 'forma-init' || !event.ports[0]) return
    window.removeEventListener('message', start)
    // Forms may run client handlers, but never navigate or submit to a remote destination.
    window.addEventListener('submit', (e) => e.preventDefault())
    const port = event.ports[0],
      pending = new Map()
    // 手势只在推荐流中转交父页，不影响编辑器预览或独立导出。
    let focused = false
    function gestures() {
      let interacted = false
      function send(action, amount) {
        if (action === 'played') {
          if (interacted) return
          interacted = true
        }
        port.postMessage({ type: 'gesture', action, amount })
      }
      bindSwipe(document.documentElement, () => !focused, send, port)
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') send('escape')
        if (focused || !['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(e.key)) send('played')
        if (focused || e.defaultPrevented || e.target.closest?.('input,textarea,select,[contenteditable]'))
          return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          send(e.key === 'ArrowDown' ? 'next' : 'prev')
        }
      })
    }
    let seq = 0,
      lastResult = -Infinity,
      broken = false
    function report(e) {
      broken = true
      port.postMessage({ type: 'error', error: String(e?.message || e || '应用执行时出错').slice(0, 1000) })
    }
    window.__reportError = report
    window.onerror = (m, src, line, col, error) => report(error || m)
    window.onunhandledrejection = (e) => report(e.reason)
    const request = (type, payload) =>
      new Promise((resolve, reject) => {
        const id = ++seq
        pending.set(id, { resolve, reject })
        port.postMessage({ type, id, payload })
      })
    window.__records = (payload) => request('db', payload)
    window.__community = (payload) => request('community', payload)
    const insert = (tag, text) => {
      const node = document.createElement(tag)
      node.textContent = text
      document.head.appendChild(node)
    }
    // 沙箱内取静态首帧，主页面只通过 img 展示。画布的像素不会随 DOM 克隆复制。
    function capture() {
      const copy = document.body.cloneNode(true)
      const canvases = document.body.querySelectorAll('canvas')
      copy.querySelectorAll('canvas').forEach((node, i) => {
        const img = document.createElement('img')
        for (const attr of node.attributes) img.setAttribute(attr.name, attr.value)
        const css = getComputedStyle(canvases[i])
        img.style.cssText +=
          ';display:' +
          css.display +
          ';width:' +
          css.width +
          ';height:' +
          css.height +
          ';image-rendering:' +
          css.imageRendering
        img.src = canvases[i].toDataURL()
        node.replaceWith(img)
      })
      copy.querySelectorAll('script,iframe,object,embed,link').forEach((n) => n.remove())
      const html = document.createElement('html')
      const head = document.createElement('head')
      document.head.querySelectorAll('style').forEach((el) => head.append(el.cloneNode(true)))
      html.append(head, copy)
      const xhtml = new XMLSerializer().serializeToString(html)
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${innerWidth}" height="${innerHeight}"><foreignObject width="100%" height="100%">` +
        xhtml +
        '</foreignObject></svg>'
      port.postMessage({ type: 'cover', svg })
    }
    port.onmessage = ({ data }) => {
      if (data.type === 'focus-mode') {
        focused = data.value
        document.documentElement.toggleAttribute('data-feed', !focused)
        return
      }
      if (data.type === 'db-result') {
        const req = pending.get(data.id)
        if (!req) return
        pending.delete(data.id)
        lastResult = performance.now()
        if (data.error) req.reject(new Error(data.error))
        else req.resolve(data.rows)
        return
      }
      if (data.type !== 'mount') return
      if (data.playing) gestures()
      try {
        insert('style', data.css)
        insert('script', data.runtime)
        insert('script', data.code)
        let attempts = 0
        const feed = data.cover || data.playing
        const settleMs = 100
        const settling = () => lastResult + settleMs - performance.now()
        const waiting = () => pending.size || settling() > 0
        const ready = () => {
          if (broken) return
          // 存档返回后，React 还可能通过后续 effect 生成关卡和牌面。
          if (waiting() || !document.getElementById('root')?.childElementCount) {
            if (++attempts > 90) return report('页面没有成功渲染，请检查 App.tsx')
            const remaining = settling()
            setTimeout(ready, feed && !pending.size && remaining > 0 ? Math.ceil(remaining) : 55)
          } else if (feed) {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                if (broken) return
                if (waiting()) ready()
                else if (data.cover) capture()
                else port.postMessage({ type: 'ready' })
              }),
            )
          } else port.postMessage({ type: 'ready' })
        }
        // 滑动动画期间就检查首帧。仍须等存档稳定并连续绘制两帧，编辑器保持原来的启动时序。
        setTimeout(ready, feed ? settleMs : 190)
      } catch (e) {
        report(e)
      }
    }
    // 浏览器建立跨进程 iframe 后，第一条消息可能早于首次布局。等待实际视口再启动游戏。
    function listen() {
      if (!innerWidth || !innerHeight) return window.addEventListener('resize', listen, { once: true })
      port.postMessage({ type: 'listening' })
    }
    listen()
  }
  window.addEventListener('message', start)
})()
