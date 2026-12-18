import React from 'react'

export function Landscape() {
  const ridge = (n: number, left: number, y: number, scale: number) => {
    return Array.from({ length: n }, (_, i) => {
      const h = (0.45 + 0.55 * Math.abs(Math.sin(i * 18.67 + left))) * scale
      const x = left + i * 10,
        top = y + 9 * Math.sin(i / 4) - h
      return (
        <path
          key={i}
          transform={`translate(${x} ${top}) scale(${h / 62})`}
          d="M0 0l-6 21 3-2-7 16 5-2-10 18 6-3-9 13h36L9 48l6 3-10-18 5 2-7-16 3 2Z"
        />
      )
    })
  }
  return (
    <svg viewBox="0 0 700 210" preserveAspectRatio="xMaxYMid slice" className="land" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2=".18" y2="1">
          <stop stopColor="#a6e3db" />
          <stop offset=".56" stopColor="#fff5c8" />
          <stop offset="1" stopColor="#b4e3cb" />
        </linearGradient>
        <linearGradient id="water" x1="0" y1="1" x2="0" y2="0">
          <stop stopColor="#5ac1b5" />
          <stop offset="1" stopColor="#d8eed0" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#daf4e8" />
          <stop offset=".22" stopColor="#d9f4e9" />
          <stop offset=".65" stopColor="#d9f4e9" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="mount" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#3ca8a0" />
          <stop offset="1" stopColor="#8ed4b9" />
        </linearGradient>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill="url(#sky)" d="M0 0h700v210H0z" />
      <circle cx="500" cy="66" r="37" fill="#fffbd8" />
      <g fill="#fff9da" opacity=".72">
        <path d="M524 45h115l-50-4-21 2zM386 70h118l-25-3-13 1-14-4-21 2-8 2zM555 69h80l-11-2-15-1-12 1z" />
      </g>
      <path
        fill="#a9dcbd"
        d="M200 76l129-12 39 9 28 8 31-2 21 7 25-3 33 9 55-15 21-1 25-10 22-1 71-11v90H200z"
      />
      <path
        fill="#81cbb8"
        d="M212 68l42 3 24-6 11 6 15 5 6-1 42 16 42-2 26 8 20-1 43 11 92-14 57-3 68 14v43H212z"
      />
      <path
        fill="url(#mount)"
        d="M356 125l23-9 27-3 39-13 26 1 15 1 42-11 26-6 31-15 36 1 36-20 43-8v101H356z"
      />
      <path fill="#45ad98" d="M126 58l68-4 47 10 10 7 48 13 20 10 31-1 55 19 27 4 44 19H126z" />
      <path fill="#258d80" d="M700 41l-19 12-15 4-17 15-15 3-16 9-41 8-13 5-21 4-26 11-47 11h230z" />
      <path fill="url(#water)" d="M0 123h700v87H0z" />
      <g stroke="#fff7ca" strokeLinecap="round">
        {Array.from({ length: 22 }, (_, i) => (
          <path
            key={i}
            opacity={1 - i / 27}
            d={`M${482 + Math.sin(i * 8) * 16} ${125 + i * 3.9}h${12 + Math.sin(i * 5) * 12 + i * 1.8}`}
          />
        ))}
      </g>
      <path fill="#419f87" d="M110 94l124-10 32 9 41 20 44 10 35 6 46 7-38 2-284 5z" />
      <g fill="#0b7770">
        {ridge(21, 568, 119, 28)}
        <path d="M539 128l38-11 48-9 75-32v55l-66 1z" />
      </g>
      <path
        fill="#257f72"
        opacity=".18"
        d="M700 133l-90 25 8-6-29 3 37-12-56-8zM380 139l-93 35-163-11v-40z"
      />
      <path fill="#359584" d="M160 106l77 10 34 6 51 12 28 10 37 8-121 5-106-9z" />
      <g fill="#09645e">
        {ridge(17, 560, 162, 48)}
        <path d="M536 169l37-16 49-8 57-18 21-30v82z" />
      </g>
      <g fill="#054e4c">
        {ridge(14, 611, 164, 96)}
        <path d="M449 210l45-17 26-5 24-12 35-8 64-20 57-5v67z" />
      </g>
      <g fill="#0b393d">
        {ridge(11, 632, 196, 95)}
        <path d="M520 210l180-40v40z" />
      </g>
      <g fill="#21786b">
        {ridge(13, 182, 170, 44)}
        <path d="M84 133h128l119 38 89 39H84z" />
      </g>
      <g fill="#145c54">
        {ridge(12, 248, 210, 80)}
        <path d="M95 186l195-13 93 28 63 9H95z" />
      </g>
      <g stroke="#286862" fill="none" strokeWidth="1.6" strokeLinecap="round">
        <path d="M413 44q6 0 8 4 3-5 9-6M440 30q3 0 5 3 1-3 6-4M448 53q3 0 5 3 2-3 5-3" />
      </g>
      <path filter="url(#grain)" opacity=".12" d="M0 0h700v210H0z" />
      <path fill="url(#mist)" d="M0 0h700v210H0z" />
    </svg>
  )
}

export const colors = ['#21a880', '#ffb351', '#6b92ed', '#f1827a', '#a292df']

export function Trend({ rows, today, month }) {
  const [span, setSpan] = React.useState(7)
  const [hover, setHover] = React.useState(-1)
  const end =
    month === today.slice(0, 7)
      ? +today.slice(-2)
      : new Date(+month.slice(0, 4), +month.slice(5), 0).getDate()
  const dates = Array.from({ length: span }, (_, i) => {
    const date = new Date(month + '-01T12:00:00Z')
    date.setUTCDate(end - span + 1 + i)
    return date.toISOString().slice(0, 10)
  })
  const values = dates.map((d) =>
    rows.filter((r) => r.date === d && r.category !== '收入').reduce((s, r) => s + Number(r.amount), 0),
  )
  const high = Math.max(100, Math.ceil(Math.max(...values) / 100) * 100)
  const X = (i: number) => 6 + (i * 328) / (span - 1),
    Y = (v: number) => 109 - (v / high) * 100
  let d = 'M' + X(0) + ' ' + Y(values[0])
  for (let i = 1; i < span; i++) {
    const m = (X(i - 1) + X(i)) / 2
    d += ` C${m} ${Y(values[i - 1])} ${m} ${Y(values[i])} ${X(i)} ${Y(values[i])}`
  }
  return (
    <section>
      <h3>
        支出趋势
        <select
          value={span}
          onChange={(e) => {
            setSpan(+e.target.value)
            setHover(-1)
          }}
        >
          <option value={7}>近 7 天</option>
          <option value={14}>近 14 天</option>
          <option value={30}>近 30 天</option>
        </select>
      </h3>
      <div className="plot">
        <div className="ticks">
          {[high, high * 0.75, high * 0.5, high * 0.25, 0].map((n) => (
            <span key={n}>{n}</span>
          ))}
        </div>
        <div
          className="graph"
          onMouseLeave={() => setHover(-1)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setHover(
              Math.min(span - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (span - 1)))),
            )
          }}
        >
          <svg viewBox="0 0 340 120" preserveAspectRatio="none" width="100%" height="126">
            <defs>
              <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--accent)" stopOpacity=".27" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {[9, 34, 59, 84, 109].map((y) => (
              <path
                key={y}
                d={`M0 ${y}h340`}
                stroke="currentColor"
                strokeOpacity=".10"
                strokeDasharray="4 4"
              />
            ))}
            <path d={d + ' V109 H6 Z'} fill="url(#fill)" />
            <path
              d={d}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2.6"
              vectorEffect="non-scaling-stroke"
            />
            {values.map((v, i) => (
              <circle
                key={i}
                cx={X(i)}
                cy={Y(v)}
                r={i === hover ? 5 : span > 7 ? 1 : 3.5}
                fill="white"
                stroke="var(--accent)"
                strokeWidth="2"
              />
            ))}
          </svg>
          {hover >= 0 && (
            <span
              className="tip"
              style={{ left: Math.min(80, Math.max(12, (hover / (span - 1)) * 100)) + '%' }}
            >
              {dates[hover]?.slice(5)} · ¥{values[hover]}
            </span>
          )}
          <div className="days">
            {dates
              .filter((_, i) => span === 7 || i % Math.ceil(span / 7) === 0)
              .map((d) => (
                <span key={d}>{d.slice(5).replace('-', '/')}</span>
              ))}
          </div>
        </div>
      </div>
    </section>
  )
}

export function Split({ stats, total }) {
  let offset = 0
  return (
    <section>
      <h3>支出分类</h3>
      <div className="split">
        <div className="circle">
          <svg viewBox="0 0 110 110" width="100%">
            {!total && <circle cx="55" cy="55" r="45" stroke="#e2eae8" strokeWidth="14" fill="none" />}
            {stats.map(([name, num], i) => {
              const percent = total ? (num / total) * 100 : 0
              const start = offset
              offset += percent
              return (
                <circle
                  key={name}
                  cx="55"
                  cy="55"
                  r="45"
                  pathLength="100"
                  stroke={colors[i]}
                  strokeWidth="14.5"
                  strokeDasharray={Math.max(0, percent - 0.55) + ' 100'}
                  strokeDashoffset={-start}
                  fill="none"
                  transform="rotate(-90,55,55)"
                />
              )
            })}
          </svg>
          <div>
            <small>总支出</small>
            <b>{total.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</b>
          </div>
        </div>
        <div className="legend">
          {stats.map(([name, num], i) => (
            <div key={name}>
              <i style={{ background: colors[i] }} />
              {name}
              <b>{total ? Math.round((num / total) * 100) : 0}%</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
