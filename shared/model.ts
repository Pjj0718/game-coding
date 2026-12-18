import { z } from 'zod'
import { skillRefs, type SkillChoice } from './skills'

export const pathSchema = z
  .string()
  .max(140)
  .regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:[jt]sx?|css|json)$/)
export const workspaceSchema = z
  .record(pathSchema, z.string().max(90000))
  .refine(
    (f) => Object.keys(f).length <= 30 && JSON.stringify(f).length < 200000,
    '最多 30 个文件或 20 万字符',
  )
export const filesSchema = workspaceSchema.refine((f) => !!f['App.tsx']?.trim(), '需要 App.tsx 入口')
export const title = z.string().trim().min(1).max(50)
export const mode = z.enum(['example', 'manual', 'model', 'restore', 'local'])
export const aspectRatioSchema = z.enum(['16:9', '9:16', '4:3', '3:4'])
export type AspectRatio = z.infer<typeof aspectRatioSchema>
export const defaultAspectRatio: AspectRatio = '9:16'
export const maxVersionActions = 48
const replySchema = z.object({
  question: z.string().max(500),
  answer: z.string().min(1).max(4000),
})
export type TaskReply = z.infer<typeof replySchema>
export const commitSchema = z.object({
  revision: z.number().int().nonnegative(),
  aspectRatio: aspectRatioSchema.nullable().optional(),
  files: filesSchema,
  title: title.optional(),
  request: z.string().max(4000),
  replies: z.array(replySchema).optional(),
  summary: z.string().max(1000),
  mode,
  actions: z.array(z.string().max(240)).max(maxVersionActions).default([]),
})
export const generateSchema = z.object({
  revision: z.number().int().nonnegative(),
  aspectRatio: aspectRatioSchema.nullable().optional(),
  prompt: z.string().trim().min(1).max(4000),
  local: z.boolean().default(false),
  skills: skillRefs.optional(),
  resume: z.string().uuid().optional(),
  // 明确区分在输入框发送“继续”和点击空白的继续按钮。兼容旧版客户端。
  hasReply: z.boolean().optional(),
})
export const checkResultSchema = z.object({
  id: z.string().uuid(),
  error: z.string().min(1).max(2000).optional(),
})
export type AgentCheck = { type: 'check'; id: string; kind: 'build' | 'preview'; files: Files }
export type PausedTask = {
  skills?: SkillChoice[]
  id: string
  reason: 'ask' | 'stalled' | 'time' | 'budget'
  message: string
  request: string
  replies?: TaskReply[]
  recentSteps?: string[]
  plan: string[]
  expires: number
}
export const gameTemplate = z.enum(['jump', 'tide', 'pairs'])
export const gameSizes = {
  '4:3': { width: 640, height: 480 },
  '3:4': { width: 480, height: 640 },
  '16:9': { width: 768, height: 432 },
  '9:16': { width: 432, height: 768 },
} satisfies Record<AspectRatio, { width: number; height: number }>
export function ratioValue(ratio: AspectRatio) {
  const { width, height } = gameSizes[ratio]
  return width / height
}
export const template = z.enum(['ledger', 'tasks', 'blank', ...gameTemplate.options])
export type Template = z.infer<typeof template>
export const releaseSchema = z.object({
  name: title,
  description: z.string().trim().max(100),
  revision: z.number().int().positive(),
})
export type Release = z.infer<typeof releaseSchema> & {
  id: string
  active: boolean
  aspectRatio: AspectRatio
}
export type Player = { id: string; nickname: string }
export type Game = Release & {
  authorId: string
  author: string
  projectId: string | null
  published: string
  following: boolean
  likes: number
  liked: boolean
  favorite: boolean
  played: string | null
}
export type GameBuild = { code: string; css: string }
export const dataSchema = z
  .object({
    collection: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/),
    op: z.enum(['list', 'add', 'update', 'remove']),
    id: z.string().uuid().optional(),
    body: z
      .record(
        z
          .string()
          .min(1)
          .max(64)
          .refine((k) => !['__proto__', 'constructor', 'prototype', 'id'].includes(k)),
        z.json(),
      )
      .optional(),
  })
  .refine(
    (x) =>
      (x.op === 'list' || x.op === 'add' || x.id) &&
      (x.op === 'list' || x.op === 'remove' || (x.body && JSON.stringify(x.body).length <= 24000)),
  )
export type Mutation = z.infer<typeof dataSchema>
export type Files = Record<string, string>
export type ProjectRef = {
  id: string
  name: string
  revision: number
  updated: string
  aspectRatio: AspectRatio | null
}
export type Version = Omit<z.infer<typeof commitSchema>, 'files' | 'title'> & { created: string }
export type Project = ProjectRef & { versions: Version[]; files: Files; paused?: PausedTask }
export type Draft = {
  title?: string
  files: Files
  summary: string
  mode: Version['mode']
  replies?: TaskReply[]
}
export type Row = { id: string; collection: string; body: Record<string, unknown>; created: string }
export type Generation = z.infer<typeof generateSchema>
export type AgentUpdate = { type: 'step' | 'progress'; text: string } | { type: 'plan'; steps: string[] }
export type EventData =
  | AgentUpdate
  | AgentCheck
  | { type: 'paused'; paused: PausedTask }
  | { type: 'error'; text: string }
  | { type: 'result'; draft: Draft }
export type Boot = { projects: ProjectRef[]; model: string | null; store: string; player: Player }
