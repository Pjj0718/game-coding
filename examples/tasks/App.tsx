import { useState } from 'react'
import { useRecords } from '@platform/sdk'
import { CheckCircle2, Circle, Plus, Trash2, Check } from 'lucide-react'
import './styles.css'
const dark = false
export default function App() {
  const { rows, add, remove, update } = useRecords('tasks')
  const [text, setText] = useState('')
  const [filter, setFilter] = useState(0)
  const [priority, setPriority] = useState(false)
  const completed = rows.filter((r) => r.done).length
  return (
    <main className={dark ? 'night' : ''}>
      <article>
        <time>{new Date().toLocaleDateString('zh-CN', { dateStyle: 'full' })}</time>
        <h1>今天的计划</h1>
        <label>
          已完成 {completed} / {rows.length}
          <progress value={completed} max={rows.length || 1} />
        </label>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (text.trim()) {
              await add({ text: text.trim(), priority, done: false })
              setText('')
              setFilter(0)
            }
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="写下想做的事"
            required
          />
          <button type="button" className={priority ? 'active' : ''} onClick={() => setPriority(!priority)}>
            {priority && <Check size={14} />}重要
          </button>
          <button className="plus" title="添加任务">
            <Plus size={19} />
          </button>
        </form>
        <nav>
          {['全部', '待完成', '已完成', '重要'].map((s, i) => (
            <button key={s} className={i === filter ? 'active' : ''} onClick={() => setFilter(i)}>
              {s}
            </button>
          ))}
        </nav>
        {rows
          .filter((r) => [true, !r.done, r.done, r.priority][filter])
          .map((r) => (
            <div key={r.id}>
              <button title="切换状态" onClick={() => update(r.id, { done: !r.done })}>
                {r.done ? <CheckCircle2 size={19} /> : <Circle size={19} />}
              </button>
              <span className={r.done ? 'done' : ''}>{r.text}</span>
              <button onClick={() => update(r.id, { priority: !r.priority })}>
                {r.priority ? '重要' : '普通'}
              </button>
              <button title="删除任务" onClick={() => remove(r.id)}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        {!rows.length && <p>添加第一条计划吧</p>}
      </article>
    </main>
  )
}
