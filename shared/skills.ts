import { z } from 'zod'

export const skillId = z.string().regex(/^[a-z0-9-]{1,64}$/)
export const conditionLimit = 240
const mode = z.enum(['auto', 'manual'])
const skillVersion = z.number().int().positive()
export const skillRefs = z
  .array(z.object({ id: skillId, revision: skillVersion }))
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length)
export type SkillRef = z.infer<typeof skillRefs>[number]
export type SkillChoice = SkillRef & { name: string }
export type SkillCandidate = SkillChoice & { condition: string }
export type SkillMode = z.infer<typeof mode>
export type SkillSummary = SkillCandidate & {
  description: string
  category: string
  author: string
  added: boolean
  mode: SkillMode
  defaultCondition: string
}
export type Skill = SkillSummary & { content: string }
export type SkillInstruction = SkillChoice & { mode: SkillMode; content: string }
export const skillChange = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), revision: skillVersion }),
  z.object({
    action: z.literal('configure'),
    mode,
    condition: z.string().trim().min(1).max(conditionLimit),
    revision: skillVersion,
  }),
  z.object({ action: z.literal('remove') }),
])
export type SkillChange = z.infer<typeof skillChange>
