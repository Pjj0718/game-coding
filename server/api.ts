import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { config, generate } from './agent'
import { AgentTask } from './agent-context'
import { Pause } from './agent-tools'
import { AgentSessions } from './agent-sessions'
import { AgentRun } from './agent-run'
import { PreviewUnavailable, projectCheck } from './agent-check'
import { ClientError, type Storage } from './storage'
import { skillChange, skillId } from '../shared/skills'
import { communityRequest } from '../shared/community'
import {
  aspectRatioSchema,
  releaseSchema,
  checkResultSchema,
  commitSchema,
  dataSchema,
  generateSchema,
  template,
  title,
  type AgentCheck,
  type ProjectRef,
} from '../shared/model'

const roundStartsPerMinute = 30
const communityPayload = z.strictObject({
  revision: z.number().int().positive(),
  request: communityRequest,
})

export function api(db: Storage, transport?: typeof fetch, createCheck = projectCheck) {
  const app = new Hono<{
    Variables: { owner: string; project: ProjectRef; scope: string }
  }>()
  const sessions = new AgentSessions()
  const enabled = config.enabled || !!transport
  const recent = new Map<string, number[]>()
  const running = new Map<string, AgentRun>()
  const creating = new Map<string, Promise<ProjectRef>>()
  function current(owner: string, id: string) {
    const run = running.get(owner)
    return run?.projectId === id ? run : undefined
  }
  function rate(key: string, n: number) {
    const now = Date.now()
    for (const [k, l] of recent) if (l.at(-1)! < now - 60000) recent.delete(k)
    const history = (recent.get(key) || []).filter((t) => now - t < 60000)
    if (history.length >= n) throw new ClientError('操作过于频繁，请稍后再试。', 429)
    recent.set(key, [...history, now])
  }
  app.onError((e, c) => {
    if (e instanceof ClientError) return c.json({ error: e.message }, e.status)
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return c.json({ error: '输入不合法，检查文件名、数据格式或内容长度。' }, 400)
    console.error('请求失败', e.name, (e as any).code || e.cause?.constructor.name)
    return c.json({ error: '服务未能完成操作，请稍后再试。' }, 500)
  })
  app.use('/api/*', bodyLimit({ maxSize: 1_200_000 }), async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (c.req.header('x-forma') !== '1' || c.req.header('sec-fetch-site') === 'cross-site')
      throw new ClientError('请从工作台打开', 403)
    const host = c.req.header('host') || ''
    const origin = c.req.header('origin')
    if (
      (origin && new URL(origin).host !== host) ||
      (process.env.HOST !== '0.0.0.0' && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
    )
      throw new ClientError('请从工作台打开', 403)
    let key = getCookie(c, 'forma_sid') ?? ''
    const newSession = !/^[a-f0-9]{64}$/.test(key)
    if (newSession) {
      if (c.req.path !== '/api/boot') throw new ClientError('会话已过期，请刷新页面', 403)
      key = randomBytes(32).toString('hex')
      setCookie(c, 'forma_sid', key, {
        httpOnly: true,
        sameSite: 'Strict',
        maxAge: 60 * 60 * 24 * 180,
        path: '/',
        secure: process.env.COOKIE_SECURE === '1',
      })
    }
    c.set('owner', createHash('sha256').update(key).digest('hex'))
    if (c.req.method !== 'GET') rate('requests:' + key, 150)
    await next()
  })
  app.get('/api/boot', async (c) => {
    const owner = c.get('owner')
    const active = running.get(owner)
    const projects = await db.list(owner)
    const player = await db.games.player(owner)
    return c.json({
      projects,
      runningProjectId: active?.state.id ? active.projectId : undefined,
      player,
      model: enabled ? config.id : null,
      reasoningEffort: enabled ? config.reasoningEffort : undefined,
      store: db.kind,
      continuous: enabled && config.continuous,
    })
  })
  app.get('/api/games', async (c) =>
    c.json(await db.games.feed((await db.games.player(c.get('owner'))).id)),
  )
  app.get('/api/skills', async (c) => {
    const player = await db.games.player(c.get('owner'))
    return c.json(await db.skills.list(player.id, c.req.query('scope') === 'mine'))
  })
  app.get('/api/skills/:id', async (c) => {
    const player = await db.games.player(c.get('owner'))
    return c.json(await db.skills.get(player.id, skillId.parse(c.req.param('id'))))
  })
  app.post('/api/skills/:id', async (c) => {
    const player = await db.games.player(c.get('owner'))
    await db.skills.change(
      player.id,
      skillId.parse(c.req.param('id')),
      skillChange.parse(await c.req.json()),
    )
    return c.json({ ok: true })
  })
  app.post('/api/profile', async (c) => {
    const player = await db.games.player(c.get('owner'))
    const nickname = z
      .string()
      .trim()
      .min(1)
      .max(18)
      .parse((await c.req.json()).nickname)
    await db.games.rename(player.id, nickname)
    return c.json({ ...player, nickname })
  })
  app.get('/api/games/:id/play', async (c) => c.json(await db.games.play(c.req.param('id'))))
  app.post('/api/games/:id/activity', async (c) => {
    const { action, value } = z
      .object({ action: z.enum(['liked', 'favorite', 'played', 'follow']), value: z.boolean() })
      .parse(await c.req.json())
    await db.games.activity((await db.games.player(c.get('owner'))).id, c.req.param('id'), action, value)
    return c.json({ ok: true })
  })
  app.post('/api/games/:id/community', async (c) => {
    const { revision, request } = communityPayload.parse(await c.req.json())
    const owner = c.get('owner')
    if (request.op === 'start') rate('rounds:' + owner, roundStartsPerMinute)
    const player = await db.games.player(owner)
    return c.json(await db.community(c.req.param('id'), player.id, revision, request))
  })
  app.post('/api/games/:id/data', async (c) => {
    const game = c.req.param('id')
    const { revision, request } = z
      .object({ revision: z.number().int().positive(), request: dataSchema })
      .parse(await c.req.json())
    const current = await db.games.current(game)
    if (current.revision !== revision) throw new ClientError('游戏已更新，请重新打开。', 409)
    const player = await db.games.player(c.get('owner'))
    const rows = await db.mutate({ game, player: player.id }, request)
    return c.json(rows.map((r) => ({ ...r.body, id: r.id })))
  })
  app.post('/api/projects', async (c) => {
    const owner = c.get('owner')
    const input = z
      .object({
        template,
        aspectRatio: aspectRatioSchema.optional(),
        draftIds: z.array(z.string().uuid()).max(40).default([]),
      })
      .parse(await c.req.json())
    const openOrCreate = async () => {
      if (input.template === 'blank') {
        const empty = (await db.emptyProjects(owner)).find(
          (p) =>
            !input.draftIds.includes(p.id) &&
            !current(owner, p.id) &&
            !sessions.view(owner + ':' + p.id, p),
        )
        if (empty) {
          if (input.aspectRatio && input.aspectRatio !== empty.aspectRatio)
            return db.setRatio(empty, input.aspectRatio)
          return empty
        }
      }
      if ((await db.list(owner)).length >= 40) throw new ClientError('最多保存 40 个项目，请先移除旧项目。')
      return db.create(owner, input.template, input.aspectRatio)
    }
    // 同一访客快速连点或多标签页并发新建时，后一个请求要能看到前一个请求刚创建的空白项目。
    const previous = creating.get(owner)
    const result = previous ? previous.then(openOrCreate, openOrCreate) : openOrCreate()
    creating.set(owner, result)
    try {
      return c.json(await result)
    } finally {
      if (creating.get(owner) === result) creating.delete(owner)
    }
  })
  app.use('/api/projects/:id/*', async (c, next) => {
    c.set('project', await db.find(c.get('owner'), c.req.param('id')))
    c.set('scope', c.get('owner') + ':' + c.get('project').id)
    await next()
  })
  app.post('/api/projects/:id/ratio', async (c) => {
    const p = c.get('project')
    const input = z
      .object({
        aspectRatio: aspectRatioSchema,
        revision: z.number().int().nonnegative(),
        previous: aspectRatioSchema.nullable(),
      })
      .parse(await c.req.json())
    if (current(c.get('owner'), p.id)) throw new ClientError('正在生成游戏，暂时无法更改画面比例。', 409)
    if (input.revision !== p.revision || input.previous !== p.aspectRatio)
      throw new ClientError('项目已经在别处更新，请刷新后继续。', 409)
    return c.json(await db.setRatio(p, input.aspectRatio))
  })
  app.post('/api/projects/:id/publish', async (c) => {
    const form = releaseSchema
      .extend({ aspectRatio: aspectRatioSchema.optional() })
      .parse(await c.req.json())
    const p = await db.detail(c.get('project'))
    if (p.aspectRatio && form.aspectRatio && form.aspectRatio !== p.aspectRatio)
      throw new ClientError('画面比例已更新，请刷新后再发布。', 409)
    return c.json(await db.games.publish(p, (await db.games.player(c.get('owner'))).id, form))
  })
  app.post('/api/projects/:id/unpublish', async (c) => {
    await db.games.unpublish(c.get('project').id, (await db.games.player(c.get('owner'))).id)
    return c.json({ ok: true })
  })
  app.get('/api/projects/:id/view', async (c) => {
    const run = current(c.get('owner'), c.get('project').id)
    const p = await db.detail(c.get('project'))
    return c.json({
      ...p,
      paused: sessions.view(c.get('scope'), p),
      active: run?.state.id ? run.state : undefined,
    })
  })
  app.get('/api/projects/:id/events/:runId', (c) => {
    const run = current(c.get('owner'), c.get('project').id)
    c.header('X-Accel-Buffering', 'no')
    if (!run || run.state.id !== c.req.param('runId')) {
      // 查询项目和重连之间可能刚好保存或暂停。客户端重新读取项目即可。
      return streamSSE(c, (stream) => stream.writeSSE({ data: JSON.stringify({ type: 'sync' }) }))
    }
    return streamSSE(c, (stream) => run.watch(stream, c.req.raw.signal))
  })
  app.post('/api/projects/:id/stop', async (c) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(await c.req.json())
    const run = current(c.get('owner'), c.get('project').id)
    if (run?.state.id === id) {
      if (run.saving) throw new ClientError('正在保存，请稍候。', 409)
      run.stop()
    }
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/check', async (c) => {
    const { id, error } = checkResultSchema.parse(await c.req.json())
    sessions.report(c.get('scope'), id, error)
    current(c.get('owner'), c.get('project').id)?.checked(id)
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/discard', async (c) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(await c.req.json())
    if (sessions.view(c.get('scope'), c.get('project'))?.id === id) sessions.discard(c.get('scope'))
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/rename', async (c) => {
    await db.rename(c.get('project'), title.parse((await c.req.json()).name))
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/delete', async (c) => {
    if (current(c.get('owner'), c.get('project').id))
      throw new ClientError('请先停止该项目的生成任务。', 409)
    await db.remove(c.get('project'))
    sessions.discard(c.get('scope'))
    return c.json({ ok: true })
  })
  app.get('/api/projects/:id/version/:rev', async (c) =>
    c.json(await db.snapshot(c.get('project'), Number(c.req.param('rev')))),
  )
  // 阻止旧页面写入项目的版本指针，历史预览只读上面的快照接口。
  app.post('/api/projects/:id/switch', () => {
    throw new ClientError('历史版本仅供预览，请刷新工作台。', 409)
  })
  app.post('/api/projects/:id/save', async (c) => {
    if (current(c.get('owner'), c.get('project').id))
      throw new ClientError('项目正在生成，暂时不能覆盖版本。', 409)
    const { draftId, ...commit } = commitSchema
      .extend({ draftId: z.string().uuid().optional() })
      .parse(await c.req.json())
    const p = await db.save(c.get('project'), commit, draftId)
    sessions.discard(c.get('scope'))
    return c.json(await db.detail(p))
  })
  app.get('/api/projects/:id/records', async (c) => c.json(await db.records(c.get('project'))))
  app.post('/api/projects/:id/data', async (c) => {
    const request = dataSchema.parse(await c.req.json())
    const rows = await db.mutate(c.get('project'), request)
    return c.json(rows.map((r) => ({ ...r.body, id: r.id })))
  })
  app.post('/api/projects/:id/generate', async (c) => {
    const p = await db.detail(c.get('project')),
      input = generateSchema.parse(await c.req.json())
    if (!p.revision && !p.aspectRatio) throw new ClientError('请先选择游戏比例。')
    if (input.aspectRatio !== undefined && input.aspectRatio !== p.aspectRatio)
      throw new ClientError('画面比例已更新，请刷新后再生成。', 409)
    if (p.revision !== input.revision) throw new ClientError('版本已更新，请刷新项目。', 409)
    const key = c.get('owner')
    if (p.agentDraft && (input.local || !enabled || !input.runId))
      throw new ClientError('当前项目有工作草稿，请使用模型工作台继续。', 409)
    if (input.skills?.length && (input.resume || input.local || !enabled))
      throw new ClientError('请在新建的模型任务中选择 Skill。')
    const hasReply = input.hasReply === true || input.prompt !== '继续'
    const library =
      (!input.resume || hasReply) && !input.local && enabled
        ? await db.skills.forTask((await db.games.player(key)).id, input.skills ?? [])
        : undefined
    if (running.has(key)) throw new ClientError('已有任务正在运行，请稍后再试。', 429)
    if (input.resume && (input.local || !enabled)) throw new ClientError('请使用原模型继续任务。')
    if (!input.local && enabled) {
      rate('total', 20)
      rate('model:' + key, 10)
    }
    const scope = c.get('scope')
    const entry = input.resume ? sessions.take(scope, p, input.resume) : undefined
    const task = entry?.task ?? new AgentTask(p, input.prompt, library)
    if (entry) {
      task.base.aspectRatio = p.aspectRatio
      if (entry.info.reason === 'ask' || hasReply)
        task.answer(entry.info.reason === 'ask' ? entry.info.message : '', input.prompt, library)
      task.check = 'unchecked'
    } else sessions.discard(scope)
    const resumable = !!input.runId && !input.local && enabled
    const run = new AgentRun(p.id, {
      id: resumable ? input.runId! : '',
      request: task.request,
      replies: [...task.replies],
      phase: task.phase,
      progress: '正在准备…',
      actions: [...(entry?.info.recentSteps ?? [])],
    })
    running.set(key, run)
    const send = run.send.bind(run)
    async function execute() {
      try {
        const browserCheck = sessions.checker(scope, (event: AgentCheck) => send(event))
        const backgroundCheck = createCheck(db, p)
        const draft = await generate(p, input, run.signal, send, transport, {
          task,
          check: async (kind, files, signal) => {
            if (!resumable) return browserCheck(kind, files, signal)
            try {
              return await backgroundCheck(kind, files, signal)
            } catch (error) {
              signal.throwIfAborted()
              // 兼容尚未安装后台浏览器的旧部署，不能跳过真实启动检查。
              if (!(error instanceof PreviewUnavailable) || !run.observed) throw error
              await send({ type: 'step', text: '后台检查不可用，改用当前工作台预检' })
              return browserCheck(kind, files, signal)
            }
          },
        })
        run.signal.throwIfAborted()
        if ('answer' in draft) {
          run.saving = true
          await db.recordAnswer(p, {
            ...draft,
            id: run.state.id || randomUUID(),
            revision: p.revision,
            request: task.request,
            replies: task.replies,
            actions: run.state.actions,
          })
          await send({ type: 'sync' })
        } else if (resumable) {
          // 只有最后一次修改后的代码通过预检才能提交。保存不依赖任何页面的连接。
          if (task.check !== 'previewed') throw new ClientError('未通过预览检查，草稿未提交。')
          run.saving = true
          await send({ type: 'step', text: '预检通过，保存版本' })
          await db.save(
            p,
            commitSchema.parse({
              ...draft,
              request: task.request,
              replies: task.replies,
              revision: p.revision,
              aspectRatio: p.aspectRatio,
              actions: run.state.actions,
            }),
            p.agentDraft?.id,
          )
          await send({ type: 'sync' })
        } else {
          await send({ type: 'result', draft: { ...draft, replies: task.replies } })
        }
      } catch (e) {
        const message =
          e instanceof ClientError || e instanceof PreviewUnavailable
            ? e.message
            : '生成中断，请检查服务配置并重试。'
        if (run.signal.aborted) {
          if (resumable) {
            const { id, request, replies, actions } = run.state
            const stopped = { id, request, replies, actions, revision: p.revision }
            const work = task.phase === 'execute' ? task.checkpoint(id) : undefined
            try {
              await db.recordStop(p, stopped, work)
              await send({ type: 'stopped', task: stopped, agentDraft: work ?? p.agentDraft })
            } catch {
              await send({ type: 'error', text: '任务已停止，但未能保存本次进度。输入已保留。' })
            }
          } else await send({ type: 'stopped' })
        } else if (e instanceof Pause || (resumable && !run.saving)) {
          // 用户关闭标签页后也能查看出错原因、原始输入和最近操作，不自动重试付费请求。
          const pause = e instanceof Pause ? e : new Pause('error', message)
          await send({
            type: 'paused',
            paused: sessions.pause(scope, task, pause, run.state.actions, run.state.usage),
          })
        } else await send({ type: 'error', text: message })
      } finally {
        running.delete(key)
        run.finish()
      }
    }
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, (stream) => {
      const watching = run.watch(stream, c.req.raw.signal)
      void execute()
      return watching
    })
  })
  return app
}
