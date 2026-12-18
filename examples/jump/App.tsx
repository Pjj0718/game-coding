import { useEffect, useRef, useState } from 'react'
import { useRecords } from '@platform/sdk'
import './styles.css'

const W = 240,
  H = 300,
  ink = '#301950'
const bunny = [
  '      oo    oo      ',
  '     owwwo owwwo    ',
  '     owppwowppwo    ',
  '     owppwowppwo    ',
  '     owppwowppwo    ',
  '     owppwowppwo    ',
  '    owwwwwwwwwwo    ',
  '   owwwwwwwwwwwwo   ',
  '  owwwwwwwwwwwwwwo  ',
  '  owwwwbwwwwwbwwwo  ',
  '  owwwwbbwwwwbbwwo  ',
  '  owpppwwbwwbwwppo  ',
  '   owwwwwwbbwwwwo   ',
  '    ovwwwwwwwwvo    ',
  'ooo oorrRRRRRroo    ',
  'orrorrRRrrrRRrooo   ',
  ' orrroowwwwwwwwwo   ',
  '  oooowwwwwwwvvwo   ',
  '    ovvwwwwwwwooo   ',
  '     ovvvvvvvvo     ',
  '    owwwoooowwwo    ',
  '    ooooo   oooo    ',
]
const palette = {
  o: ink,
  w: '#fffef6',
  v: '#d6d3fe',
  p: '#ff98b7',
  b: '#241741',
  r: '#ef3761',
  R: '#ff765f',
}
const star = [
  '     yy     ',
  '    ywwy    ',
  '    ywwy    ',
  '   ywwwfy   ',
  'yyywwffyyyyy',
  'ywwffffffffy',
  ' yfffbffbfy ',
  '  yffffffy  ',
  '  yffffffy  ',
  ' yffyyyyffy ',
  ' yyyy  yyyy ',
]
const gold = { y: '#e2782a', w: '#fff8af', f: '#ffda35', b: ink }
const letters = {
  S: '01111 11000 11000 01110 00011 00011 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  A: '01110 11011 11011 11111 11011 11011 11011',
  R: '11110 11011 11011 11110 11100 11010 11011',
  H: '11011 11011 11011 11111 11011 11011 11011',
  O: '01110 11011 11011 11011 11011 11011 01110',
  P: '11110 11011 11011 11110 11000 11000 11000',
}
function world(canvas: HTMLCanvasElement, playing: boolean) {
  const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1) || W / H
  const side = Math.max(0, Math.round((H * aspect - W) / 2))
  const extra = Math.max(0, Math.round((W / aspect - H) / 2))
  canvas.width = W + side * 2
  canvas.height = H + extra * 2
  const ctx = canvas.getContext('2d')!
  ctx.translate(side, extra)
  let seed = 2837
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function rect(x, y, w, h, c) {
    ctx.fillStyle = c
    ctx.fillRect(Math.round(x), Math.round(y), w, h)
  }
  function sprite(rows, colors, x, y, k = 1) {
    rows.forEach((line, i) =>
      line.split('').forEach((cell, j) => {
        if (colors[cell]) rect(x + j * k, y + i * k, k, k, colors[cell])
      }),
    )
  }
  function disk(cx, cy, r, c) {
    for (let i = -r; i <= r; i++) {
      const w = Math.round(Math.sqrt(r * r - i * i))
      rect(cx - w, cy + i, w * 2 + 1, 1, c)
    }
  }
  function flash(x, y, r, c = '#fff7cc') {
    rect(x - r, y, 2 * r + 1, 1, c)
    rect(x, y - r, 1, 2 * r + 1, c)
    if (r > 2) rect(x - 1, y - 1, 3, 3, c)
  }
  function island(x, y, w, deep) {
    const d = deep ? 21 : 9
    for (let i = 0; i < w; i += 2) {
      const edge = Math.min(i, w - i - 2)
      const h = Math.max(
        3,
        Math.round(
          d * Math.min(1, (edge + 5) / 22) * (0.54 + 0.36 * Math.sin(i * 0.36) ** 2 + rand() * 0.38),
        ),
      )
      rect(x + i, y, 2, h + 2, ink)
      rect(x + i, y + 2, 2, h - 2, '#413171')
      rect(x + i, y + 2, 2, Math.max(1, h - 6), i % 10 < 6 ? '#85517d' : '#69417a')
      if (i % 6 === 0) rect(x + i, y + 3, 2, 3, '#be776c')
      if (i % 14 === 0 && deep) {
        rect(x + i, y + 2, 1, h + 5, '#205365')
        rect(x + i - 1, y + h + 2, 2, 2, '#42ad70')
      }
    }
    rect(x - 2, y - 2, w + 4, 5, ink)
    rect(x - 1, y - 2, w + 2, 4, '#157865')
    rect(x, y - 3, w, 4, '#50ce58')
    rect(x + 1, y - 3, w - 2, 2, '#cefa57')
    for (let i = 0; i < w - 3; i += 3) {
      rect(x + i, y, 3, 1 + Math.floor(rand() * 4), i % 2 ? '#2ea849' : '#48c846')
      if (deep && rand() < 0.55) {
        const k = 2 + Math.floor(rand() * 4)
        rect(x + i, y - 3 - k, 1, k, '#6ac946')
        rect(x + i - 1, y - 4 - k, 3, 2, i % 2 ? '#fff69c' : '#ff89a7')
      }
    }
  }
  function background() {
    const gradient = ctx.createLinearGradient(0, -extra, 0, H)
    ;[
      '#181445',
      '#34206d',
      '#5831a1',
      '#8253cf',
      '#bf7be1',
      '#f9a5be',
      '#ffc896',
      '#d28fdb',
      '#61489c',
    ].forEach((c, i) => gradient.addColorStop(i / 8, c))
    ctx.fillStyle = gradient
    ctx.fillRect(-side, -extra, canvas.width, canvas.height)
    for (let i = 0; i < canvas.width * 2; i++) {
      const x = rand() * canvas.width - side,
        y = rand() * (190 + extra) - extra
      rect(x, y, 1, 1, ['#fff4df', '#af8eef', '#ffb8ee', '#ffffff52'][i % 4])
      if (i % 24 === 0) flash(x, y, 2)
    }
    for (let n = 0; n < 5; n++) {
      let x = [35, 82, 167, 227, 57][n],
        y = [101, 26, 18, 68, 145][n]
      for (let i = 0; i < 19; i++)
        rect(x + i, y - Math.floor(i * 0.6), 2, 1, 'rgba(255,215,245,' + (1 - i / 19) * 0.8 + ')')
      flash(x, y, 1)
    }
    function planet(x, y, r, colors) {
      for (let i = -r; i <= r; i++) {
        const w = Math.round(Math.sqrt(r * r - i * i))
        rect(x - w, y + i, 2 * w + 1, 1, colors[2])
        rect(x - w, y + i, Math.round(w * (1.35 - (i / r) * 0.6)), 1, colors[1])
        rect(x - w, y + i, Math.round(w * (0.53 - (i / r) * 0.45)), 1, colors[0])
        if (i % 5 === 0) rect(x - w + 1, y + i, w, 1, '#ffffff38')
      }
      for (let i = -r * 1.65; i < r * 1.65; i++) {
        const a = Math.sqrt(1 - (i / r / 1.65) ** 2)
        const yy = y - i * 0.36
        if (Math.abs(i) > r * 0.8) rect(x + i, yy - a * r * 0.29, 1, 2, colors[1])
        rect(x + i, yy + a * r * 0.29, 1, 2, colors[0])
        rect(x + i, yy + a * r * 0.29 + 2, 1, 1, colors[2])
      }
    }
    planet(34, 111, 17, ['#ffe2a6', '#ff9a98', '#c858af'])
    planet(196, 34, 10, ['#bdf6ff', '#79c3ff', '#6962ec'])
    for (let layer = 0; layer < 3; layer++) {
      const colors = [
        ['#ffddc8', '#ffaecb', '#d786ca'],
        ['#f8aad1', '#dc88ca', '#b069bd'],
        ['#d098ec', '#a077dc', '#8155c0'],
      ][layer]
      for (let i = -Math.ceil(side / 10) - 2; i < 28 + side / 10; i++) {
        const x = i * 10,
          y = 156 + layer * 28 + Math.round(30 * Math.sin(i * 0.15) + rand() * 12)
        const r = 8 + Math.floor(rand() * 18)
        disk(x, y, r, colors[0])
        disk(x, y + 3, r, colors[1])
        disk(x + 4, y + 11, r, colors[2])
        rect(x - r, y + 15, r * 2, 28, colors[2])
      }
    }
    for (let layer = 0; layer < 4; layer++) {
      const color = ['#915dba', '#6f4ca5', '#49367f', '#30255f'][layer]
      for (let i = -side; i < W + side; i += 2) {
        const height = Math.round(
          203 + layer * 26 + 13 * Math.sin(i * 0.064 + layer * 4) + 10 * Math.sin(i * 0.027) + rand() * 6,
        )
        rect(i, height, 2, H + extra - height, color)
        if (rand() < 0.2) {
          const h = Math.round(8 + rand() * (layer + 1) * 8)
          for (let j = 0; j < h; j += 2) {
            const s = 1 + Math.floor((j + (j % 7)) * 0.19)
            rect(i - s, height - h + j, 2 * s, 2, color)
          }
        }
      }
    }
  }
  function title() {
    const pixels = []
    let x = 13
    for (const ch of 'STAR HOP') {
      if (ch === ' ') {
        x += 9
        continue
      }
      letters[ch].split(' ').forEach((row, i) =>
        row.split('').forEach((v, j) => {
          if (v === '1') pixels.push([x + Math.floor(j * 4.55), 51 + i * 5, i])
        }),
      )
      x += 29
    }
    for (const [px, py] of pixels) rect(px - 2, py - 2, 9, 14, '#291342')
    for (const [px, py] of pixels) rect(px, py + 3, 5, 6, '#a04050')
    for (const [px, py, i] of pixels)
      rect(px, py, 5, 5, ['#fffbe7', '#fff6ba', '#ffea70', '#ffdb4e', '#ffbe34', '#ffad32', '#ff8932'][i])
  }
  // 大厅的标题和浮岛都是静止的，和天空一起绘制一次。开始游戏或尺寸变化时重建。
  background()
  if (!playing) {
    title()
    if (side > 55) {
      island(-side + 10, 142, 56, true)
      island(W + side - 80, 203, 69, true)
    }
    island(2, 177, 33, false)
    island(203, 155, 41, false)
    island(66, 190, 108, true)
  }
  const bg = ctx.getImageData(0, 0, canvas.width, canvas.height)
  function drawSky(t) {
    ctx.putImageData(bg, 0, 0)
    for (let i = 0; i < 27; i++) {
      const y = (i * 37) % 179
      if (!playing && y >= 46 && y <= 94) continue
      let size = Math.sin(t * 2 + i * 6.85)
      if (size > 0.25) flash((i * 57) % W, y, Math.floor(size * 3), i % 2 ? '#fffbe9' : '#ffd269')
    }
  }
  function lobby(t) {
    drawSky(t)
    if (side > 55) {
      sprite(star, gold, -side + 32, 108 + Math.cos(t * 2) * 4, 1)
      sprite(star, gold, W + side - 50, 168 + Math.sin(t * 2) * 4, 1)
    }
    sprite(star, gold, 41, 141 + Math.sin(t * 2) * 3, 1)
    sprite(star, gold, 171, 118 + Math.cos(t * 2) * 3, 1)
    sprite(star, gold, 186, 193 + Math.sin(t * 2) * 3, 1)
    sprite(star, gold, 22, 205 + Math.cos(t * 2) * 3, 1)
    const lift = Math.round(Math.abs(Math.sin(t * 2.45)) * 14)
    rect(106 + lift / 2, 184, 29 - lift, 2, '#4f9d43')
    sprite(bunny, palette, 100, 143 - lift, 2)
    flash(94, 154 - lift, 3)
    flash(144, 132 - lift, 3)
    flash(64, 116, 2)
    flash(207, 99, 3)
  }
  return {
    side,
    extra,
    lobby,
    drawSky,
    island,
    hero: (x, y) => sprite(bunny, palette, x - 10, y - 22),
    coin: (x, y) => sprite(star, gold, x - 6, y - 18),
  }
}

export default function App() {
  const ref = useRef<HTMLCanvasElement>(null)
  const { rows, add, update, loading, error } = useRecords('journey')
  const [mode, setMode] = useState('home')
  const [score, setScore] = useState(0)
  const [saving, setSaving] = useState(false)
  const [sound, setSound] = useState(false)
  const audio = useRef<AudioContext | null>(null)
  const saved = rows[0]
  const best = saved?.best || 0
  function tone(n: number) {
    const a = audio.current
    if (!a || a.state !== 'running') return
    const v = a.createOscillator(),
      g = a.createGain()
    v.type = 'square'
    v.frequency.value = n
    g.gain.value = 0.035
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.14)
    v.connect(g)
    g.connect(a.destination)
    v.start()
    v.stop(a.currentTime + 0.15)
  }
  function toggle() {
    if (!audio.current) audio.current = new AudioContext()
    if (sound) audio.current.suspend()
    else audio.current.resume().then(() => tone(740))
    setSound(!sound)
  }
  useEffect(() => {
    const canvas = ref.current!,
      still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const playing = mode === 'playing'
    const lobbyFrameMs = 1000 / 24
    let draw = world(canvas, playing)
    function resize() {
      if (!canvas.clientWidth || !canvas.clientHeight) return
      draw = world(canvas, playing)
      if (!playing) draw.lobby(still ? 0 : performance.now() / 1000)
    }
    window.addEventListener('resize', resize)
    let x = 120,
      y = 184,
      vy = -4.9,
      dx = 0,
      frame = 0,
      last = 0,
      climb = 0,
      stars = 0,
      points = 0,
      target: number | undefined
    const platforms = Array.from({ length: 9 }, (_, i) => ({
      x: i ? 120 + Math.sin(i * 1.7) * 43 : 120,
      y: 187 - i * 40,
      coin: i > 0,
    }))
    const keys = new Set<string>()
    function steer(e: PointerEvent) {
      target =
        ((e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth) * canvas.width - draw.side
    }
    function move(e: PointerEvent) {
      if (e.buttons) steer(e)
    }
    function keydown(e: KeyboardEvent) {
      keys.add(e.code)
      target = undefined
    }
    function up(e: KeyboardEvent) {
      keys.delete(e.code)
    }
    canvas.onpointerdown = steer
    canvas.onpointermove = move
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', up)
    function finish() {
      setMode('end')
      tone(165)
      const result = { best: Math.max(best, points), stars: (saved?.stars || 0) + stars }
      setSaving(true)
      ;(saved ? update(saved.id, result) : add(result)).catch(() => {}).finally(() => setSaving(false))
    }
    function render(ms: number) {
      if (!playing) {
        if (!last || ms - last >= lobbyFrameMs) {
          draw.lobby(still ? 0 : ms / 1000)
          last = ms - ((ms - last) % lobbyFrameMs)
        }
      } else {
        const dt = Math.min(1.8, (ms - (last || ms - 16.6)) / 16.67)
        last = ms
        const input =
          target === undefined
            ? Number(keys.has('ArrowRight') || keys.has('KeyD')) -
              Number(keys.has('ArrowLeft') || keys.has('KeyA'))
            : Math.max(-1, Math.min(1, (target - x) / 10))
        dx += (input * 2.85 - dx) * 0.4 * dt
        x = Math.max(10 - draw.side, Math.min(W + draw.side - 10, x + dx * dt))
        const prev = y
        vy += 0.165 * dt
        y += vy * dt
        for (const p of platforms) {
          if (vy > 0 && prev <= p.y && y >= p.y && Math.abs(p.x - x) < 26) {
            vy = -4.9
            y = p.y
            tone(440)
          }
          if (p.coin && Math.abs(p.x - x) < 16 && Math.abs(p.y - y - 2) < 15) {
            p.coin = false
            stars++
            tone(880)
          }
        }
        if (y < 120) {
          const delta = 120 - y
          climb += delta
          y = 120
          for (const p of platforms) {
            p.y += delta
            if (p.y > 328 + draw.extra) {
              const top = platforms.reduce((a, b) => (a.y < b.y ? a : b))
              p.x = Math.max(28 - draw.side, Math.min(212 + draw.side, top.x + (Math.random() - 0.5) * 122))
              p.y = top.y - 40
              p.coin = true
            }
          }
        }
        points = Math.floor(climb / 4) + stars * 10
        setScore(points)
        draw.drawSky(ms / 1000)
        for (const p of platforms) {
          draw.island(Math.round(p.x) - 21, Math.round(p.y) + 3, 42, false)
          if (p.coin) draw.coin(p.x, p.y)
        }
        draw.hero(x, y)
        if (y > H + draw.extra + 20) {
          finish()
          return
        }
      }
      if (playing || !still) frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      canvas.onpointerdown = canvas.onpointermove = null
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', up)
    }
  }, [mode])
  return (
    <main>
      <canvas ref={ref} width={W} height={H} />
      <div className="topline">
        <b>
          <svg viewBox="0 0 16 16">
            <path fill="#ffce44" d="M4 1h8v1h3v5h-2v1h-2v1H9v3h3v2H4v-2h3V9H5V8H3V7H1V2h3z" />
            <path fill="#613567" d="M2 3h2v3H2zm10 0h2v3h-2z" />
            <path fill="#fff5b7" d="M5 2h2v5H6V6H5z" />
          </svg>
          {mode === 'playing' ? score : '最佳 ' + best}
        </b>
        <button aria-label={sound ? '关闭音效' : '开启音效'} onClick={toggle}>
          <svg viewBox="0 0 24 24">
            <path fill="white" d="M3 9h4l5-5v16l-5-5H3z" />
            <path
              fill="none"
              stroke="white"
              strokeWidth="2"
              strokeLinecap="round"
              d={sound ? 'M15 8q4 4 0 8m3-11q7 7 0 14' : 'M16 10l5 5m-5 0 5-5'}
            />
          </svg>
        </button>
      </div>
      {mode !== 'playing' && (
        <footer>
          {mode === 'end' && <strong>本局 {score} 分</strong>}
          <button
            className="start"
            disabled={loading || saving}
            onClick={() => {
              tone(650)
              setScore(0)
              setMode('playing')
            }}
          >
            <i />
            {mode === 'home' ? '开始游戏' : '再来一次'}
          </button>
          <p>{error ? '存档失败，请稍后重试' : '点击或拖动左右移动 · 自动跳跃'}</p>
        </footer>
      )}
    </main>
  )
}
