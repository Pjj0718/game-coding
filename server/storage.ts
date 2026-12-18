import { PGlite } from '@electric-sql/pglite'
import { drizzle as local } from 'drizzle-orm/pglite'
import { drizzle as remote } from 'drizzle-orm/node-postgres'
import { sql, type SQL } from 'drizzle-orm'
import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type {
  ProjectRef,
  Project,
  Version,
  ConversationEntry,
  AnswerTurn,
  AgentDraft,
  Files,
  Row,
  Mutation,
  StoppedTask,
  commitSchema,
} from '../shared/model'
import type { z } from 'zod'
import { gameStore } from './games'
import { community } from './community'
import type { CommunityRequest } from '../shared/community'
import { skillStore } from './skills'
import { defaultAspectRatio, gameTemplate, type AspectRatio, type Template } from '../shared/model'
import { example } from './templates'

export class ClientError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409 | 429 | 403 = 400,
  ) {
    super(message)
  }
}

export async function openStorage(
  url = process.env.DATABASE_URL,
  directory = process.env.FORMA_DATA || '.forma/pg',
) {
  if (!url && directory !== 'memory://') mkdirSync(resolve(directory, '..'), { recursive: true })
  const connection = url ? new Pool({ connectionString: url, max: 4 }) : new PGlite(directory)
  if (connection instanceof PGlite) await connection.waitReady
  const db = connection instanceof Pool ? remote(connection) : local(connection)
  async function query<T>(statement: SQL): Promise<T[]> {
    return (await db.execute(statement)).rows as T[]
  }
  for (const script of [
    'server/schema.sql',
    'server/games.sql',
    'server/skills.sql',
    'server/community.sql',
  ])
    for (const part of readFileSync(script, 'utf8')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await query(sql.raw(part))
    }

  const ref = sql.raw('id, name, revision, updated, aspect_ratio AS "aspectRatio"')
  const hasMessages = sql`(EXISTS (SELECT 1 FROM forma_stopped_tasks s WHERE s.project_id=p.id)
    OR EXISTS (SELECT 1 FROM forma_agent_answers a WHERE a.project_id=p.id))`
  async function list(owner: string) {
    return query<ProjectRef>(
      sql`SELECT ${ref}, (revision>0 OR ${hasMessages}) AS "hasConversation"
          FROM forma_projects p WHERE owner_key=${owner} ORDER BY updated DESC`,
    )
  }
  async function emptyProjects(owner: string) {
    // 只有完全没有对话、版本和存档的未命名项目才能复用。
    return query<ProjectRef>(sql`SELECT ${ref} FROM forma_projects p
      WHERE owner_key=${owner} AND revision=0 AND name=${example('blank').name}
      AND NOT EXISTS (SELECT 1 FROM forma_versions v WHERE v.project_id=p.id)
      AND NOT ${hasMessages}
      AND NOT EXISTS (SELECT 1 FROM forma_records r WHERE r.project_id=p.id)
      ORDER BY updated DESC, id DESC`)
  }
  async function find(owner: string, id: string) {
    const [p] = await query<ProjectRef>(
      sql`SELECT ${ref} FROM forma_projects WHERE owner_key=${owner} AND id=${id}`,
    )
    if (!p) throw new ClientError('未找到这个项目', 404)
    return p
  }
  async function snapshot(p: ProjectRef, rev: number) {
    const [file] = await query<{ files: Files }>(
      sql`SELECT files FROM forma_versions WHERE project_id=${p.id} AND revision=${rev}`,
    )
    if (!file) throw new ClientError('找不到这个版本', 404)
    return file.files
  }
  async function detail(p: ProjectRef): Promise<Project> {
    const [workspace] = await query<{ draft: AgentDraft | null }>(
      sql`SELECT agent_draft AS draft FROM forma_projects WHERE id=${p.id} AND revision=${p.revision}`,
    )
    if (!workspace) throw new ClientError('项目已更新，请刷新。', 409)
    // 在同一个数据库快照内取出项目的全部对话，不读取其它版本的源码。
    type Turn =
      | (Version & { kind: 'version' })
      | (StoppedTask & { kind: 'stopped' })
      | (Omit<AnswerTurn, 'answer'> & { summary: string })
    const rows = await query<Turn>(sql`
      SELECT 'version' AS kind,NULL::text AS id,revision,request,replies,summary,mode,actions,created,
        COALESCE(parent_revision,revision-1) AS "parentRevision",chat_order
      FROM forma_versions WHERE project_id=${p.id}
      UNION ALL
      SELECT 'stopped',run_id,revision,request,replies,NULL,NULL,actions,created,NULL,chat_order
      FROM forma_stopped_tasks WHERE project_id=${p.id}
      UNION ALL
      SELECT kind,run_id,revision,request,replies,answer,NULL,actions,created,NULL,chat_order
      FROM forma_agent_answers WHERE project_id=${p.id}
      ORDER BY chat_order NULLS FIRST,created,revision,id NULLS FIRST`)
    const versions: Version[] = []
    const stopped: StoppedTask[] = []
    const conversation: ConversationEntry[] = []
    for (const row of rows) {
      if (row.kind === 'stopped') {
        const { id, revision, request, replies, actions } = row
        stopped.push({ id, revision, request, replies, actions })
        conversation.push({ kind: 'stopped', id })
      } else if (row.kind !== 'version') {
        const { kind, id, revision, request, replies, actions, summary: answer } = row
        conversation.push({ kind, id, revision, request, replies, actions, answer })
      } else {
        const { revision, request, replies, summary, mode, actions, created } = row
        // 兼容旧版工作台的恢复副本，差异对比使用被复制的版本。
        const original = mode === 'restore' ? Number(/^恢复至 v(\d+)$/.exec(request)?.[1]) : 0
        const parentRevision = original > 0 && original < revision ? original : row.parentRevision
        versions.push({ revision, parentRevision, request, replies, summary, mode, actions, created })
        conversation.push({ kind: 'version', revision })
      }
    }
    versions.sort((a, b) => b.revision - a.revision)
    return {
      ...p,
      versionHistory: versions.map(({ revision, parentRevision, request, mode, created }) => ({
        revision,
        parentRevision,
        request,
        mode,
        created,
      })),
      versions,
      stopped,
      conversation,
      agentDraft: workspace.draft ?? undefined,
      files: p.revision ? await snapshot(p, p.revision) : {},
    }
  }
  async function recordAnswer(p: ProjectRef, turn: AnswerTurn) {
    await query(sql`WITH inserted AS (
      INSERT INTO forma_agent_answers(project_id,run_id,revision,kind,request,replies,answer,actions)
      VALUES(${p.id},${turn.id},${p.revision},${turn.kind},${turn.request},${JSON.stringify(turn.replies)}::jsonb,${turn.answer},${JSON.stringify(turn.actions)}::jsonb)
      ON CONFLICT (project_id,run_id) DO NOTHING RETURNING project_id
    ) UPDATE forma_projects SET updated=now() WHERE id IN (SELECT project_id FROM inserted)`)
  }
  async function recordStop(p: ProjectRef, task: StoppedTask, draft?: AgentDraft) {
    // 重复停止同一任务不能覆盖后续的草稿。只读操作停止时保留原工作区。
    await query(sql`WITH inserted AS (
      INSERT INTO forma_stopped_tasks(project_id,run_id,revision,request,replies,actions)
      VALUES(${p.id},${task.id},${p.revision},${task.request},${JSON.stringify(task.replies)}::jsonb,${JSON.stringify(task.actions)}::jsonb)
      ON CONFLICT (project_id,run_id) DO NOTHING RETURNING project_id
    ) UPDATE forma_projects SET updated=now(), agent_draft=COALESCE(${draft ? JSON.stringify(draft) : null}::jsonb,agent_draft)
      WHERE id IN (SELECT project_id FROM inserted) AND revision=${p.revision}`)
  }
  async function create(owner: string, kind: Template, ratio: AspectRatio | null = null) {
    if (kind === 'blank' || gameTemplate.safeParse(kind).success) ratio ??= defaultAspectRatio
    const id = randomUUID(),
      start = example(kind)
    const [p] = await query<ProjectRef>(sql`WITH new_project AS (
      INSERT INTO forma_projects(id,owner_key,name,revision,aspect_ratio)
      VALUES(${id},${owner},${start.name},${kind === 'blank' ? 0 : 1},${ratio}) RETURNING ${ref}
    ), new_version AS (
      INSERT INTO forma_versions(project_id,revision,parent_revision,request,summary,files,mode,actions)
      SELECT id,revision,0,${start.prompt},${start.summary},${JSON.stringify(start.files)}::jsonb,'example','[]'::jsonb
      FROM new_project WHERE revision=1
    ), seed AS (
      INSERT INTO forma_records(id,project_id,collection,body)
      SELECT x.id,p.id,x.collection,x.body FROM new_project p CROSS JOIN jsonb_to_recordset(
        ${JSON.stringify(start.rows.map((r) => ({ ...r, id: randomUUID() })))}::jsonb
      ) AS x(id text,collection text,body jsonb)
    ) SELECT * FROM new_project`)
    return p
  }
  async function setRatio(p: ProjectRef, ratio: AspectRatio) {
    if (p.revision > 0) throw new ClientError('首个版本已保存，画面比例已锁定。', 409)
    const [next] = await query<ProjectRef>(sql`UPDATE forma_projects SET aspect_ratio=${ratio},updated=now()
      WHERE id=${p.id} AND revision=0 AND aspect_ratio IS NOT DISTINCT FROM ${p.aspectRatio}
      RETURNING ${ref}`)
    if (!next) throw new ClientError('项目已经在别处更新，请刷新后继续。', 409)
    return next
  }
  async function save(p: ProjectRef, value: z.infer<typeof commitSchema>, draftId?: string) {
    if (value.mode === 'restore') throw new ClientError('历史版本仅供预览，请刷新工作台。', 409)
    if (p.revision !== value.revision) throw new ClientError('项目已经在别处更新，请刷新后继续。', 409)
    if (!p.revision && !p.aspectRatio) throw new ClientError('请先选择游戏比例。')
    if (value.aspectRatio !== undefined && value.aspectRatio !== p.aspectRatio)
      throw new ClientError('画面比例已更新，请刷新后再保存。', 409)
    const [next] = await query<ProjectRef>(sql`WITH changed AS (
      UPDATE forma_projects SET revision=(SELECT COALESCE(MAX(revision),0)+1 FROM forma_versions WHERE project_id=${p.id}),
      updated=now(),name=${p.revision === 0 && value.title ? value.title : p.name},agent_draft=NULL
      WHERE id=${p.id} AND revision=${value.revision} AND aspect_ratio IS NOT DISTINCT FROM ${p.aspectRatio}
        AND (agent_draft->>'id') IS NOT DISTINCT FROM ${draftId ?? null}::text RETURNING ${ref}
    ), saved AS (
      INSERT INTO forma_versions(project_id,revision,parent_revision,request,replies,summary,files,mode,actions)
      SELECT id,revision,${value.revision},${value.request},${JSON.stringify(value.replies ?? [])}::jsonb,${value.summary},${JSON.stringify(value.files)}::jsonb,${value.mode},${JSON.stringify(value.actions)}::jsonb
      FROM changed
    ) SELECT * FROM changed`)
    if (!next) throw new ClientError('项目已经在别处更新，请刷新后继续。', 409)
    return next
  }
  // 两种作用域的读、计数、修改和删除共用同一个过滤条件。
  type Scope = ProjectRef | { game: string; player: string }
  function storage(scope: Scope) {
    if ('game' in scope)
      return {
        table: sql`game_saves`,
        columns: sql`game_id,player_id`,
        values: sql`${scope.game},${scope.player}`,
        where: sql`game_id=${scope.game} AND player_id=${scope.player}`,
      }
    return {
      table: sql`forma_records`,
      columns: sql`project_id`,
      values: sql`${scope.id}`,
      where: sql`project_id=${scope.id}`,
    }
  }
  async function records(p: Scope, collection?: string) {
    const { table, where } = storage(p)
    return query<Row>(sql`SELECT id,collection,body,created FROM ${table} WHERE ${where}
      ${collection ? sql`AND collection=${collection}` : sql``} ORDER BY created DESC, id ASC`)
  }
  async function mutate(p: Scope, m: Mutation) {
    const { table, columns, values, where } = storage(p)
    const match = sql`${where} AND collection=${m.collection} AND id=${m.id ?? ''}`
    const body = JSON.stringify(m.body ?? {})
    if (m.op === 'list') return records(p, m.collection)
    if (m.op === 'add') {
      if ((await query(sql`SELECT id FROM ${table} WHERE ${where} OFFSET 999 LIMIT 1`)).length)
        throw new ClientError('当前数据空间最多保存 1000 条记录')
      await query(
        sql`INSERT INTO ${table}(id,${columns},collection,body) VALUES(${randomUUID()},${values},${m.collection},${body}::jsonb)`,
      )
    } else {
      const modified = await query(
        m.op === 'remove'
          ? sql`DELETE FROM ${table} WHERE ${match} RETURNING id`
          : sql`UPDATE ${table} SET body=body || ${body}::jsonb WHERE ${match} RETURNING id`,
      )
      if (!modified.length) throw new ClientError('记录已被移除，请刷新后重试', 404)
    }
    return records(p, m.collection)
  }
  return {
    games: gameStore(query),
    community: (game: string, player: string, revision: number, request: CommunityRequest) =>
      db.transaction(async (tx) =>
        community(
          async <T>(q: SQL) => (await tx.execute(q)).rows as T[],
          { game, player, revision },
          request,
        ),
      ),
    skills: skillStore(query),
    list,
    emptyProjects,
    find,
    detail,
    snapshot,
    create,
    setRatio,
    save,
    records,
    recordStop,
    recordAnswer,
    mutate,
    kind: url ? 'PostgreSQL' : 'PGlite',
    rename: async (p: ProjectRef, name: string) =>
      query(sql`UPDATE forma_projects SET name=${name},updated=now() WHERE id=${p.id}`),
    remove: async (p: ProjectRef) => query(sql`DELETE FROM forma_projects WHERE id=${p.id}`),
    close: () => (connection instanceof Pool ? connection.end() : connection.close()),
  }
}
export type Storage = Awaited<ReturnType<typeof openStorage>>
