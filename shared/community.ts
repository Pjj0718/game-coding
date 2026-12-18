import { z } from 'zod'

export const manifestFile = 'platform.json'
export const rankingSize = 20
export const roundLifetimeMs = 24 * 60 * 60 * 1000
const maxValue = 2_147_483_647
const boardLimit = 8
const statLimit = 16
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype')
const value = z.number().int().min(0).max(maxValue)
const entries = <T extends z.ZodType>(item: T, limit: number) =>
  z.record(key, item).refine((obj) => Object.keys(obj).length <= limit, '最多 ' + limit + ' 项')
const board = z
  .strictObject({
    order: z.enum(['asc', 'desc']),
    min: value.default(0),
    max: value.default(maxValue),
    maxPerSecond: value.positive().optional(),
  })
  .refine((b) => b.min <= b.max, '最低分不得大于最高分')
const stat = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('count') }),
  z.strictObject({ type: z.literal('players') }),
  z.strictObject({ type: z.literal('sum'), max: value.positive() }),
])
const manifest = z
  .strictObject({
    season: value.positive().default(1),
    minDurationMs: value.max(roundLifetimeMs - 1).default(0),
    boards: entries(board, boardLimit).default({}),
    stats: entries(stat, statLimit).default({}),
  })
  .refine((v) => Object.keys(v.boards).length + Object.keys(v.stats).length > 0, '至少声明一个榜单或统计项')
export type CommunityRules = z.infer<typeof manifest>
export class ManifestError extends Error {}
export function readCommunity(files: Record<string, string>): CommunityRules | undefined {
  if (!Object.hasOwn(files, manifestFile)) return
  let input: unknown
  try {
    input = JSON.parse(files[manifestFile])
  } catch {
    throw new ManifestError('platform.json 不是有效的 JSON')
  }
  const parsed = manifest.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ManifestError('platform.json ' + issue.path.join('.') + ' ' + issue.message)
  }
  return parsed.data
}

export const communityRequest = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('read') }),
  z.strictObject({ op: z.literal('start') }),
  z.strictObject({
    op: z.literal('finish'),
    roundId: z.uuid(),
    scores: entries(value, boardLimit).optional(),
    stats: entries(value, statLimit).optional(),
  }),
])
export type CommunityRequest = z.infer<typeof communityRequest>
export type Settlement = Extract<CommunityRequest, { op: 'finish' }>
export type BoardView = {
  rankings: { rank: number; nickname: string; score: number; isMe: boolean }[]
  myRank: number | null
  myScore: number | null
  totalPlayers: number
}
export type CommunitySnapshot = {
  season: number
  preview: boolean
  boards: Record<string, BoardView>
  totals: Record<string, number>
}
export function emptyCommunity(rules: CommunityRules, preview: boolean): CommunitySnapshot {
  return {
    season: rules.season,
    preview,
    boards: Object.fromEntries(
      Object.keys(rules.boards).map((name) => [
        name,
        { rankings: [], myRank: null, myScore: null, totalPlayers: 0 },
      ]),
    ),
    totals: Object.fromEntries(Object.keys(rules.stats).map((name) => [name, 0])),
  }
}

// 预览和正式服共用格式和规则，线上时间和身份均以服务端为准。
export function invalidResult(rules: CommunityRules, result: Settlement, elapsed: number) {
  if (elapsed < rules.minDurationMs) return '对局时间过短'
  if (elapsed >= roundLifetimeMs) return '对局已过期，请重新开始'
  const { scores = {}, stats = {} } = result
  if (!Object.keys(scores).length && !Object.keys(stats).length) return '没有可结算的成绩或统计'
  for (const [name, score] of Object.entries(scores)) {
    const rule = rules.boards[name]
    if (!rule) return '榜单未声明 ' + name
    if (score < rule.min || score > rule.max) return '成绩超出允许范围 ' + name
    if (rule.maxPerSecond && score > (rule.maxPerSecond * elapsed) / 1000)
      return '成绩与对局时长不符 ' + name
  }
  for (const [name, amount] of Object.entries(stats)) {
    const rule = rules.stats[name]
    if (!rule) return '统计项未声明 ' + name
    if (rule.type === 'sum' ? amount > rule.max : amount !== 1) return '统计值不符合规则 ' + name
  }
}
