import { useState } from 'react'
import {
  Plus,
  Minus,
  ChevronLeft,
  ChevronRight,
  X,
  Trash2,
  Pencil,
  ArrowUpRight,
  ArrowDownRight,
  Utensils,
  ShoppingBag,
  Car,
  Gift,
  Wallet,
  MoreHorizontal,
  Search,
} from 'lucide-react'
import { useRecords } from '@platform/sdk'
import { Landscape, Trend, Split, colors } from './Charts'
import './styles.css'

const budget = 0
const dark = false
const categories = ['餐饮', '购物', '交通', '娱乐', '其他']
const icons = [Utensils, ShoppingBag, Car, Gift, MoreHorizontal]
const money = (n: number) =>
  n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

export default function App() {
  const { rows, add, remove, update, loading } = useRecords('transactions')
  const [month, setMonth] = useState(today.slice(0, 7))
  const [view, setView] = useState(false)
  const [term, setTerm] = useState('')
  const [form, setForm] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const entries = rows
    .filter((x) => x.date.startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.order ?? 999) - (a.order ?? 999))
  const stats = categories.map((name) => [
    name,
    entries.filter((x) => x.category === name).reduce((s, x) => s + Number(x.amount), 0),
  ])
  const spent = stats.reduce((sum, row) => sum + Number(row[1]), 0)
  const income = entries.filter((x) => x.category === '收入').reduce((s, x) => s + Number(x.amount), 0)
  const visible = entries
    .filter((r) => !view || (r.note + r.category + r.date).includes(term))
    .slice(0, view ? 1000 : 5)
  const change = (d: number) => {
    const date = new Date(month + '-01T00:00:00Z')
    date.setUTCMonth(date.getUTCMonth() + d)
    setMonth(date.toISOString().slice(0, 7))
  }
  const edit = (r?: any) => {
    setDeleting(false)
    setError('')
    setForm(
      r || {
        note: '',
        category: '餐饮',
        date: month === today.slice(0, 7) ? today : month + '-01',
        amount: '',
      },
    )
  }
  async function save(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      if (deleting) await remove(form.id)
      else {
        const value = {
          note: form.note.trim() || form.category,
          amount: +Number(form.amount).toFixed(2),
          category: form.category,
          date: form.date,
        }
        if (form.id) await update(form.id, value)
        else await add(value)
        setMonth(form.date.slice(0, 7))
      }
      setForm(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className={dark ? 'dark' : ''}>
      <header>
        <strong>
          <svg viewBox="0 0 32 32" width="30" height="30">
            <rect width="32" height="32" rx="10" fill="var(--accent)" />
            <path fill="white" d="M4 22 13 8l5 8 3-4 7 10h-5l-2-4-3 5-5-8-4 7Z" />
          </svg>
          青屿记账
        </strong>
        <div className="month">
          <button title="上个月" onClick={() => change(-1)}>
            <ChevronLeft size={16} />
          </button>
          {month.slice(0, 4)} 年 {Number(month.slice(5))} 月
          <button title="下个月" onClick={() => change(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
        <button className="primary" onClick={() => edit()}>
          <Plus size={16} /> 记一笔
        </button>
      </header>
      {!view && (
        <>
          <div className="balance">
            <Landscape />
            <div className="amount">
              <span>本月结余（元）</span>
              <h1>{money(income - spent)}</h1>
              <div className="sums">
                <div>
                  <label>
                    <ArrowDownRight size={15} /> 本月收入
                  </label>
                  <b>¥ {money(income)}</b>
                </div>
                <div>
                  <label>
                    <ArrowUpRight size={15} /> 本月支出
                  </label>
                  <b>¥ {money(spent)}</b>
                </div>
              </div>
            </div>
          </div>
          {budget > 0 && (
            <section className="budget">
              <b>月度预算 ¥{budget}</b>
              <span style={{ color: spent > budget ? '#de584a' : 'var(--accent)' }}>
                {spent > budget ? '超出' : '剩余'} ¥{money(Math.abs(budget - spent))}
              </span>
              <progress value={spent} max={budget} />
            </section>
          )}
          <div className="stats">
            <Trend rows={rows} today={today} month={month} />
            <Split stats={stats} total={spent} />
          </div>
        </>
      )}
      <section className="detail">
        <h3>
          {view ? '全部明细' : '最近明细'}
          <button
            onClick={() => {
              setView(!view)
              setTerm('')
            }}
          >
            {view ? '返回概览' : '查看全部'}
            <ChevronRight size={14} />
          </button>
        </h3>
        {view && (
          <label className="search">
            <Search size={16} />
            <input
              placeholder="搜索分类、日期或备注"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
        )}
        {!visible.length && (
          <p style={{ textAlign: 'center', padding: 22 }}>{loading ? '读取中…' : '暂无明细'}</p>
        )}
        {visible.map((r) => {
          const i = categories.indexOf(r.category)
          const Icon = icons[i] || Wallet,
            color = colors[i] || '#0c9666'
          return (
            <button key={r.id} className="row" onClick={() => edit(r)}>
              <span className="icon" style={{ color, background: color + '19' }}>
                <Icon size={17} />
              </span>
              <b>{r.note}</b>
              <span>{r.category}</span>
              <span>{r.date === today ? '今天' : r.date.slice(5)}</span>
              <b style={{ color: i < 0 ? 'var(--accent)' : undefined }}>
                {i < 0 ? '+' : '−'} ¥{money(Number(r.amount))}
              </b>
              <Pencil size={13} />
            </button>
          )
        })}
      </section>
      {form && (
        <div
          className="mask"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setForm(null)
          }}
        >
          <form onSubmit={save}>
            <h3>
              {deleting ? '确定删除这笔记录？' : form.id ? '编辑记录' : '记一笔'}
              <button type="button" aria-label="关闭" onClick={() => setForm(null)}>
                <X size={18} />
              </button>
            </h3>
            {!deleting && (
              <>
                <div className="switch">
                  {['支出', '收入'].map((s, i) => (
                    <button
                      type="button"
                      key={s}
                      className={(form.category === '收入') === !!i ? 'chosen' : ''}
                      onClick={() => setForm({ ...form, category: i ? '收入' : '餐饮' })}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <label>
                  金额（元）
                  <input
                    type="number"
                    autoFocus
                    min=".01"
                    step=".01"
                    max="99999999"
                    required
                    placeholder="0.00"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  />
                </label>
                {form.category !== '收入' && (
                  <label>
                    分类
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      {categories.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  日期
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                  />
                </label>
                <label>
                  备注
                  <input
                    placeholder="记录这笔收支"
                    maxLength={44}
                    value={form.note}
                    onChange={(e) => setForm({ ...form, note: e.target.value })}
                  />
                </label>
              </>
            )}
            {error && <p>{error}</p>}
            <footer>
              {form.id && (
                <button type="button" className="del" onClick={() => setDeleting(!deleting)}>
                  {deleting ? (
                    '取消'
                  ) : (
                    <>
                      <Trash2 size={16} /> 删除
                    </>
                  )}
                </button>
              )}
              <button className="primary" disabled={busy}>
                {deleting ? '确认删除' : '保存'}
              </button>
            </footer>
          </form>
        </div>
      )}
    </main>
  )
}
