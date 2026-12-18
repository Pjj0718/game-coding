import { useEffect, useState } from 'react'
import { useRecords } from '@platform/sdk'
import './styles.css'

const candy = ['🍑', '🍭', '🍇', '🍓', '🍬', '🍋', '🍩', '🍉']
function deal(level: number) {
  const a = candy.slice(0, Math.min(8, level + 3))
  const deck = [...a, ...a]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}
export default function App() {
  const progress = useRecords('puzzles')
  if (progress.loading) return null
  return <Board progress={progress} />
}

function Board({ progress }: { progress: ReturnType<typeof useRecords> }) {
  const { rows, add, update, error } = progress
  const level = rows[0]?.level || 1
  const [cards, setCards] = useState(() => deal(level))
  const [matched, match] = useState<number[]>([])
  const [open, flip] = useState<number[]>([])
  const [moves, setMoves] = useState(0)
  const [busy, lock] = useState(false)
  const won = cards.length > 0 && matched.length === cards.length
  function start(l: number) {
    setCards(deal(l))
    flip([])
    match([])
    setMoves(0)
  }
  useEffect(() => {
    if (open.length !== 2) return
    const timer = setTimeout(() => flip([]), 650)
    return () => clearTimeout(timer)
  }, [open])
  async function choose(i: number) {
    if (busy || open.length > 1 || matched.includes(i) || open.includes(i)) return
    if (open.length === 0) {
      flip([i])
      return
    }
    setMoves(moves + 1)
    if (cards[i] !== cards[open[0]]) {
      flip([open[0], i])
      return
    }
    const done = [...matched, open[0], i]
    flip([])
    match(done)
    if (done.length === cards.length) {
      lock(true)
      const progress = { level: level + 1, lastMoves: moves + 1 }
      try {
        if (rows[0]) await update(rows[0].id, progress)
        else await add(progress)
      } catch {
      } finally {
        lock(false)
      }
    }
  }
  return (
    <main>
      <header>
        第 {level} 关　·　{moves} 步
      </header>
      <h1>糖果翻翻</h1>
      <section>
        {cards.map((c, i) => {
          const visible = open.includes(i) || matched.includes(i)
          return (
            <button
              key={i}
              aria-label={visible ? c : '翻开第' + (i + 1) + '张'}
              className={visible ? 'open' : ''}
              onClick={() => choose(i)}
            >
              {visible ? c : '?'}
            </button>
          )
        })}
      </section>
      {error ? (
        <p>存档暂不可用，请重新打开</p>
      ) : won ? (
        <button className="next" disabled={busy} onClick={() => start(level)}>
          挑战下一关
        </button>
      ) : (
        <p>翻开两张牌，找到相同的糖果</p>
      )}
    </main>
  )
}
