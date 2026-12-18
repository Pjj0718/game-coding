import { readFileSync } from 'node:fs'
import type { Draft, Project, Generation, Template } from '../shared/model'
import { ClientError } from './storage'
import { readCommunity, type CommunityRules } from '../shared/community'

const ruleCache = new Map<Template, CommunityRules | undefined>()
export function builtinRules(name: Template) {
  if (!ruleCache.has(name)) ruleCache.set(name, readCommunity(example(name).files))
  return ruleCache.get(name)
}

function date(days: number) {
  const now = new Date(Date.now() + 8 * 3600000)
  now.setUTCDate(now.getUTCDate() - days)
  return now.toISOString().slice(0, 10)
}
const games = {
  jump: ['星跃小兔', '做一款小兔向上跳跃的单人游戏，收集星星并保存最佳成绩。'],
  tide: ['深海寻光', '做个操控水母躲避海胆的深海游戏，保存收集的微光。'],
  pairs: ['糖果翻翻', '做一个糖果翻牌配对小游戏，保存关卡进度。'],
}
export function example(name: Template) {
  const files: Record<string, string> = {}
  if (name === 'jump' || name === 'tide' || name === 'pairs') {
    for (const path of ['App.tsx', 'styles.css'])
      files[path] = readFileSync('examples/' + name + '/' + path, 'utf8')
    if (name === 'pairs') files['platform.json'] = readFileSync('examples/pairs/platform.json', 'utf8')
    return {
      name: games[name][0],
      files,
      prompt: games[name][1],
      summary: '已载入单人游戏，可直接试玩或修改代码。',
      rows: [],
    }
  }
  if (name !== 'blank') {
    for (const path of name === 'ledger'
      ? ['App.tsx', 'Charts.tsx', 'styles.css']
      : ['App.tsx', 'styles.css']) {
      files[path] = readFileSync('examples/' + name + '/' + path, 'utf8')
    }
  }
  if (name === 'ledger') {
    const entries: [number, string, string, number][] = [
      [0, '午餐', '餐饮', 38],
      [0, '地铁出行', '交通', 6],
      [0, '咖啡', '餐饮', 26],
      [1, '超市采购', '购物', 128.5],
      [1, '晚餐', '餐饮', 96],
      [2, '周末电影', '娱乐', 65],
      [2, '加油', '交通', 150],
      [3, '工作午餐', '餐饮', 49],
      [3, '生鲜配送', '购物', 68],
      [4, '朋友聚餐', '餐饮', 296],
      [4, '地铁', '交通', 12],
      [5, '图书', '购物', 78],
      [6, '晚餐', '餐饮', 122],
      [6, '网约车', '交通', 47],
      [7, '演唱会', '娱乐', 260],
      [8, '通勤月卡', '交通', 180],
      [9, '生日礼物', '购物', 368],
      [10, '火锅', '餐饮', 259],
      [11, '工资', '收入', 12800],
      [12, '项目奖金', '收入', 1000],
      [13, '健身卡', '其他', 170],
      [14, '自助餐', '餐饮', 188],
      [15, '面包店', '餐饮', 25.5],
    ]
    const start = date(0).slice(0, 8) + '01'
    const rows = entries.map(([days, note, category, amount], i) => ({
      collection: 'transactions',
      body: {
        date: date(days) < start ? start : date(days),
        note,
        category,
        amount,
        order: entries.length - i,
      },
    }))
    return {
      name: '青屿记账',
      files,
      rows,
      prompt: '做一个清新简约的个人记账应用，能记录日常收支，查看消费趋势和支出分类。',
      summary: '已载入可编辑的记账示例。你可以直接记一笔，或继续描述想要的改动。',
    }
  }
  if (name === 'tasks')
    return {
      name: '今天的计划',
      files,
      prompt: '做一个能按优先级管理任务的待办清单。',
      summary: '可以添加任务、标记完成，或筛选未完成的计划。',
      rows: ['确定本周目标', '整理读书笔记', '散步 30 分钟'].map((text, i) => ({
        collection: 'tasks',
        body: { text, done: i === 2, priority: i === 0 },
      })),
    }
  return { name: '未命名项目', files, prompt: '', summary: '', rows: [] }
}

export function localChanges(p: Project, input: Generation): Draft {
  const text = input.prompt,
    files = { ...p.files }
  if (!p.revision) {
    const name = /翻牌|糖果|记忆|配对|消除/.test(text)
      ? 'pairs'
      : /水母|躲避|深海|海底/.test(text)
        ? 'tide'
        : /跳|兔|平台|星星|跑酷/.test(text)
          ? 'jump'
          : /账|消费|收入|支出/.test(text)
            ? 'ledger'
            : /任务|清单|todo|待办|计划/i.test(text)
              ? 'tasks'
              : null
    if (!name) throw new ClientError('本地可生成跳跃、深海躲避或翻牌游戏。自由创作请切换到 DeepSeek。')
    const t = example(name)
    return {
      files: t.files,
      title: t.name,
      summary: '根据需求使用了本地' + t.name + '模板。',
      mode: 'local',
    }
  }
  let source = files['App.tsx']
  const steps: string[] = []
  if (/预算/.test(text) && source.includes('const budget = ')) {
    const value = /取消|移除|关闭/.test(text) ? 0 : Number(text.match(/\d{1,8}/)?.[0] || 3000)
    source = source.replace(/const budget = \d+/, 'const budget = ' + value)
    steps.push(value ? '月度预算设为 ¥' + value : '已关闭预算')
  }
  if (/蓝色|紫色|绿色|橙色|粉色|蓝紫|主题色/.test(text) && files['styles.css']) {
    const color = text.includes('蓝')
      ? '#326bd7'
      : text.includes('绿')
        ? '#087d61'
        : text.includes('橙')
          ? '#c45a22'
          : text.includes('粉')
            ? '#c14c89'
            : '#7053cd'
    files['styles.css'] = files['styles.css'].replace(/--accent:\s*#[\da-f]+/i, '--accent: ' + color)
    steps.push('已调整主题色')
  }
  if (/深色|暗色|夜间|浅色|明亮/.test(text)) {
    const enabled = !/浅色|明亮|关闭/.test(text)
    source = source.replace(/const dark = (false|true)/, 'const dark = ' + enabled)
    steps.push('已调整明暗模式')
  }
  files['App.tsx'] = source
  if (!steps.length || JSON.stringify(files) === JSON.stringify(p.files))
    throw new ClientError('本地模板支持换色等预设调整。自由修改请切换为 DeepSeek。')
  return { files, summary: steps.join('，') + '。', mode: 'local' }
}
