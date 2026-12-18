import { useEffect, useRef, useState } from 'react'
import { startRound, useLeaderboard, useRecords, useStats } from '@platform/sdk'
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
  const leaderboard = useLeaderboard('level')
  const [showRanks, setShowRanks] = useState(false)
  const round = useRef<Promise<string | null> | null>(null)
  const [notRanked, setNotRanked] = useState(false)
  const won = cards.length > 0 && matched.length === cards.length
  function start(l: number) {
    round.current = null
    setNotRanked(false)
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
    // 第一次实际翻牌才开局，网络等待不阻塞翻牌或个人存档。
    round.current ??= startRound().catch(() => null)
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
      const save = rows[0] ? update(rows[0].id, progress) : add(progress)
      const publish = round.current.then((roundId) => {
        if (!roundId) throw Error('本局未连接排行榜')
        return leaderboard.submitScore({
          roundId,
          score: level,
          stats: { clears: 1, players: 1, moves: moves + 1 },
        })
      })
      const [, report] = await Promise.allSettled([save, publish])
      setNotRanked(report.status === 'rejected')
      lock(false)
    }
  }
  return (
    <main>
      <header>
        第 {level} 关　·　{moves} 步
      </header>
      <div className="intro">
        <h1>糖果翻翻</h1>
        <button className="score-pill" aria-label="排行榜" onClick={() => setShowRanks(true)}>
          <span aria-hidden="true">🏆</span> 排行榜 <span aria-hidden="true">›</span>
        </button>
        {notRanked && <small role="status">本局未能上榜</small>}
      </div>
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
      {showRanks && <Scores close={() => setShowRanks(false)} />}
    </main>
  )
}

function Scores({ close }: { close: () => void }) {
  const { preview, rankings, myRank, myScore, loading, error, refresh } = useLeaderboard('level')
  const { totals } = useStats()
  const [page, go] = useState(0)
  const [reading, busy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const perPage = 4
  const pages = Math.ceil(rankings.length / perPage)
  async function reload() {
    busy(true)
    try {
      await refresh()
    } catch {
      /* 读取失败时由 SDK 提供具体信息 */
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    dialog.current?.showModal()
    void reload()
  }, [])
  return (
    <dialog ref={dialog} aria-label="闯关排行榜" onClose={close}>
      <div className="score-head">
        <button aria-label="刷新排行榜" disabled={reading} onClick={reload}>
          ↻
        </button>
        <h2>{preview ? '试玩榜' : '闯关排行榜'}</h2>
        <button aria-label="关闭排行榜" onClick={close}>
          ×
        </button>
      </div>
      {loading ? (
        <div className="empty">正在读取成绩…</div>
      ) : error ? (
        <div role="alert" className="empty">
          {error}
        </div>
      ) : (
        <>
          <div className="totals">
            <span>
              通关玩家<b>{totals.players}</b>
            </span>
            <span>
              累计通关<b>{totals.clears}</b>
            </span>
            <span>
              总步数<b>{totals.moves}</b>
            </span>
          </div>
          <div className="ladder">
            {rankings.length === 0 && <div className="empty">还没有成绩，完成一关即可上榜</div>}
            {rankings.slice(page * perPage, (page + 1) * perPage).map((row, index) => (
              <div key={page * perPage + index} className={row.isMe ? 'standing mine' : 'standing'}>
                <b>{row.rank}</b>
                <span>
                  {row.nickname}
                  {row.isMe ? '（我）' : ''}
                </span>
                <strong>第 {row.score} 关</strong>
              </div>
            ))}
          </div>
          <div className="score-foot">
            {myRank === null ? '我还未上榜' : '我的排名 #' + myRank + ' · 最高 ' + myScore + ' 关'}
            {pages > 1 && (
              <span>
                <button aria-label="上一页" disabled={!page} onClick={() => go(page - 1)}>
                  ‹
                </button>
                {page + 1}/{pages}
                <button aria-label="下一页" disabled={page + 1 >= pages} onClick={() => go(page + 1)}>
                  ›
                </button>
              </span>
            )}
          </div>
          <small>
            {preview ? '仅限本次试玩，成绩不会公开' : '按最高通关关卡排名 · 同关并列 · 显示前 20 名'}
          </small>
        </>
      )}
    </dialog>
  )
}
