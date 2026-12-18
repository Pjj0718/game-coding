import { useEffect, useState, useRef } from 'react'
import { useRecords } from '@platform/sdk'
import './styles.css'

export default function App() {
  const ref = useRef<HTMLCanvasElement>(null)
  const { rows, loading, error, add, update } = useRecords('ocean')
  const [scene, show] = useState('home')
  const [score, points] = useState(0)
  const [busy, setBusy] = useState(false)
  const stash = rows[0]
  useEffect(() => {
    const canvas = ref.current!,
      c = canvas.getContext('2d')!
    let width = 400
    let x = width / 2,
      target = width / 2,
      frame = 0,
      prev = 0,
      next = 0,
      clock = 0,
      amount = 0
    const live = scene === 'play'
    const drops: { x: number; y: number; bad: boolean }[] = []
    function resize() {
      if (!canvas.clientWidth || !canvas.clientHeight) return
      const w = Math.round((canvas.clientWidth * 500) / canvas.clientHeight)
      x *= w / width
      target *= w / width
      for (const d of drops) d.x *= w / width
      width = canvas.width = w
    }
    resize()
    window.addEventListener('resize', resize)
    function circle(x, y, r, color) {
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.fillStyle = color
      c.fill()
    }
    function glow(x, y, r, color) {
      const g = c.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, color)
      g.addColorStop(1, 'transparent')
      circle(x, y, r, g)
    }
    function jelly(x, y, k, t) {
      c.save()
      c.translate(x, y)
      c.scale(k, k)
      glow(0, 0, 85, '#67ffff9f')
      for (let i = -2; i < 3; i++) {
        c.beginPath()
        c.moveTo(i * 6, 5)
        const a = Math.sin(t * 3 + i) * 7
        c.bezierCurveTo(i * 8 + a, 20, i * 6 - a, 26, i * 7 + a, 34 + 5 * Math.cos(i * 3))
        c.strokeStyle = i % 2 ? '#69c6ff' : '#82fff7'
        c.lineWidth = 3
        c.lineCap = 'round'
        c.stroke()
      }
      c.scale(1 + 0.04 * Math.sin(t * 4), 1 - 0.06 * Math.sin(t * 4))
      const g = c.createLinearGradient(0, -24, 0, 9)
      g.addColorStop(0, '#fcffff')
      g.addColorStop(0.65, '#83fcff')
      g.addColorStop(1, '#b691ff')
      c.beginPath()
      c.arc(0, 2, 24, Math.PI, 2 * Math.PI)
      c.bezierCurveTo(26, 17, -26, 17, -24, 2)
      c.fillStyle = g
      c.fill()
      circle(-8, 0, 2.5, '#143968')
      circle(8, 0, 2.5, '#143968')
      circle(-13, 3, 2.3, '#ff9cca')
      circle(13, 3, 2.3, '#ff9cca')
      circle(-8, -13, 4, '#fff')
      circle(-2, -16, 1.7, '#fff')
      c.restore()
    }
    function steer(e: PointerEvent) {
      target = Math.max(
        24,
        Math.min(
          width - 24,
          (width * (e.clientX - canvas.getBoundingClientRect().left)) / canvas.clientWidth,
        ),
      )
    }
    function key(e: KeyboardEvent) {
      target = Math.max(
        24,
        Math.min(width - 24, target + (e.key === 'ArrowLeft' ? -36 : e.key === 'ArrowRight' ? 36 : 0)),
      )
    }
    canvas.onpointermove = steer
    canvas.onpointerdown = steer
    window.addEventListener('keydown', key)
    const sea = c.createLinearGradient(0, 0, 0, 500)
    sea.addColorStop(0, '#29c6d7')
    sea.addColorStop(0.4, '#1165a3')
    sea.addColorStop(1, '#0b123e')
    function render(ms) {
      const t = ms * 0.001,
        dt = Math.min(0.04, t - (prev || t))
      prev = t
      clock += dt
      c.fillStyle = sea
      c.fillRect(0, 0, width, 500)
      for (let i = 0; i < width / 90 + 3; i++) {
        const a = 90 * i + Math.cos(t + i) * 22
        c.beginPath()
        c.moveTo(a, 0)
        c.lineTo(a + 18, 0)
        c.lineTo(a - 150, 390)
        c.lineTo(a - 200, 390)
        c.fillStyle = '#93fff615'
        c.fill()
      }
      for (let i = 1; i < 70; i++)
        circle(
          ((i * 107) % (width + 14)) + 6 * Math.sin(t + i),
          520 - ((i * 143 + t * 22) % 540),
          (i % 5) + 1,
          '#b5fffc35',
        )
      for (let i = 0; i < width / 8; i++) {
        const n = i * 8,
          h = 28 + 19 * Math.sin(i * 43) + 480 * (n / width - 0.5) ** 2
        c.beginPath()
        c.moveTo(n, 520)
        c.quadraticCurveTo(n + 22, 500 - h / 2, n - 5 + 6 * Math.cos(t + i), 500 - h)
        c.lineWidth = 7
        c.strokeStyle = i % 2 ? '#132454' : '#22659270'
        c.stroke()
      }
      if (!live) jelly(width / 2, 248 + 9 * Math.sin(t * 2), 2.5, t)
      else {
        if (clock >= next) {
          next = clock + Math.max(0.36, 0.82 - clock * 0.015)
          drops.push({
            x: 24 + Math.random() * (width - 48),
            y: -15,
            bad: clock > 2 && Math.random() < 0.4,
          })
        }
        x += (target - x) * Math.min(1, dt * 13)
        jelly(x, 393, 1, t)
        for (const d of drops) {
          d.y += (116 + clock * 3.8) * dt
          if (d.bad) {
            c.save()
            c.translate(d.x, d.y)
            c.rotate(t * 1.6)
            for (let i = 0; i < 8; i++) {
              c.rotate(Math.PI / 4)
              c.fillStyle = '#ff719b'
              c.fillRect(-2, -19, 4, 14)
            }
            circle(0, 0, 13, '#441656')
            circle(0, 0, 8, '#df4989')
            c.restore()
          } else {
            glow(d.x, d.y, 25, '#fff371')
            circle(d.x, d.y, 7, '#fff79d')
            circle(d.x - 2, d.y - 2, 3, '#fff')
          }
          if (Math.hypot(d.x - x, d.y - 393) < 31) {
            if (d.bad) {
              clock = 30
              break
            }
            d.y = 600
            points(++amount)
          }
        }
        while (drops[0]?.y > 530) drops.shift()
        c.fillStyle = 'white'
        c.textAlign = 'right'
        c.font = 'bold 19px sans-serif'
        c.fillText(Math.ceil(30 - clock) + ' s', 374, 39)
        if (clock >= 30) {
          const data = { lights: (stash?.lights || 0) + amount, dives: (stash?.dives || 0) + 1 }
          setBusy(true)
          ;(stash ? update(stash.id, data) : add(data)).catch(() => {}).finally(() => setBusy(false))
          show('end')
          return
        }
      }
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', key)
      canvas.onpointerdown = canvas.onpointermove = null
    }
  }, [scene])
  return (
    <main>
      <canvas width="400" height="500" ref={ref} />
      <b>✦　{scene === 'play' ? score : '微光 ' + (stash?.lights || 0)}</b>
      {scene !== 'play' && (
        <>
          <h1>{scene === 'home' ? '深海寻光' : '收集了 ' + score + ' 点微光'}</h1>
          <p>{error ? '存档读取或保存失败' : '左右移动，避开粉色海胆'}</p>
          <button
            disabled={loading || busy}
            onClick={() => {
              points(0)
              show('play')
            }}
          >
            {scene === 'home' ? '开始潜游' : '再潜一次'}
          </button>
        </>
      )}
    </main>
  )
}
