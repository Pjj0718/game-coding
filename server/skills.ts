import { sql, type SQL } from 'drizzle-orm'
import type {
  Skill,
  SkillCandidate,
  SkillSummary,
  SkillRef,
  SkillChange,
  SkillInstruction,
} from '../shared/skills'
import { ClientError } from './storage'

const stale = () => new ClientError('Skill 已更新或移除，请刷新后再操作。', 409)

export function skillStore(query: <T>(q: SQL) => Promise<T[]>) {
  const condition = sql`COALESCE(b.trigger_rule,s.trigger_hint)`
  const fields = sql`s.id, s.name, s.description, s.category, s.revision, a.nickname AS author,
    b.player_id IS NOT NULL AS added, COALESCE(b.trigger_mode,'auto') AS mode,
    ${condition} AS condition, s.trigger_hint AS "defaultCondition"`
  const source = (player: string) => sql`FROM studio_skills s JOIN game_players a ON a.id=s.author_id
    LEFT JOIN studio_skill_saves b ON b.skill_id=s.id AND b.player_id=${player}`

  function list(player: string, mine: boolean) {
    return query<SkillSummary>(sql`SELECT ${fields} ${source(player)}
      WHERE s.published ${mine ? sql`AND b.player_id IS NOT NULL` : sql``} ORDER BY s.updated DESC,s.id`)
  }

  async function get(player: string, id: string) {
    const [skill] = await query<Skill>(sql`SELECT ${fields}, s.content ${source(player)}
      WHERE s.id=${id} AND s.published`)
    if (!skill) throw new ClientError('找不到这个 Skill。', 404)
    return skill
  }

  async function change(player: string, id: string, cmd: SkillChange) {
    if (cmd.action === 'remove') {
      await query(sql`DELETE FROM studio_skill_saves WHERE player_id=${player} AND skill_id=${id}`)
      return
    }
    if (cmd.action === 'add') {
      const rows = await query(sql`INSERT INTO studio_skill_saves(player_id,skill_id)
        SELECT ${player},id FROM studio_skills WHERE id=${id} AND published AND revision=${cmd.revision}
        ON CONFLICT (player_id,skill_id) DO UPDATE SET skill_id=excluded.skill_id RETURNING skill_id`)
      if (!rows.length) throw stale()
      return
    }
    const rows = await query(sql`UPDATE studio_skill_saves b SET trigger_mode=${cmd.mode},
      trigger_rule=NULLIF(${cmd.condition},s.trigger_hint) FROM studio_skills s
      WHERE s.id=${id} AND s.published AND s.revision=${cmd.revision}
      AND b.player_id=${player} AND b.skill_id=s.id RETURNING b.skill_id`)
    if (!rows.length) throw stale()
  }

  // Only automatic rules are discoverable. Recheck membership, mode and rule before lazy loading.
  async function forTask(player: string, refs: SkillRef[]) {
    const automatic =
      await query<SkillCandidate>(sql`SELECT s.id,s.name,s.revision,${condition} AS condition
      ${source(player)} WHERE s.published AND b.trigger_mode='auto' ORDER BY s.id`)
    const manual: SkillInstruction[] = []
    if (refs.length) {
      const ids = sql.join(
        refs.map((r) => sql`${r.id}`),
        sql`,`,
      )
      const rows =
        await query<SkillInstruction>(sql`SELECT s.id,s.name,s.revision,s.content,b.trigger_mode AS mode
        ${source(player)} WHERE s.id IN (${ids}) AND s.published AND b.trigger_mode='manual'`)
      for (const ref of refs) {
        const item = rows.find((r) => r.id === ref.id && r.revision === ref.revision)
        if (!item) throw new ClientError('所选 Skill 已变化，请从个人库重新选择手动 Skill。', 409)
        manual.push(item)
      }
    }
    async function load(candidate: SkillCandidate) {
      const [item] =
        await query<SkillInstruction>(sql`SELECT s.id,s.name,s.revision,s.content,b.trigger_mode AS mode
        ${source(player)} WHERE s.id=${candidate.id} AND s.published AND s.revision=${candidate.revision}
        AND b.trigger_mode='auto' AND ${condition}=${candidate.condition}`)
      if (!item) throw stale()
      return item
    }
    return { automatic, manual, load }
  }
  return { list, get, change, forTask }
}
