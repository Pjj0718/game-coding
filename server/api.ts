import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { config, generate } from './agent'
import { AgentTask } from './agent-context'
import { Pause } from './agent-tools'
import { AgentSessions } from './agent-sessions'
import { ClientError, type Storage } from './storage'
import { skillChange, skillId } from '../shared/skills'
import {
  aspectRatioSchema,
  releaseSchema,
  checkResultSchema,
  commitSchema,
  dataSchema,
  generateSchema,
  template,
  title,
  type EventData,
  type ProjectRef,
} from '../shared/model'

export function api(db: Storage, transport?: typeof fetch) {
  const app = new Hono<{
    Variables: { owner: string; project: ProjectRef; scope: string }
  }>()
  const sessions = new AgentSessions()
  const enabled = config.enabled || !!transport
  const recent = new Map<string, number[]>()
  const running = new Map<string, string>()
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
    const projects = await db.list(owner)
    const player = await db.games.player(owner)
    return c.json({ projects, player, model: enabled ? config.id : null, store: db.kind })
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
    if ((await db.list(owner)).length >= 40) throw new ClientError('最多保存 40 个项目，请先移除旧项目。')
    const input = z
      .object({ template, aspectRatio: aspectRatioSchema.optional() })
      .parse(await c.req.json())
    return c.json(await db.create(owner, input.template, input.aspectRatio))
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
    if (running.get(c.get('owner')) === p.id)
      throw new ClientError('正在生成游戏，暂时无法更改画面比例。', 409)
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
    const p = await db.detail(c.get('project'))
    return c.json({ ...p, paused: sessions.view(c.get('scope'), p) })
  })
  app.post('/api/projects/:id/check', async (c) => {
    const { id, error } = checkResultSchema.parse(await c.req.json())
    sessions.report(c.get('scope'), id, error)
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
    await db.remove(c.get('project'))
    sessions.discard(c.get('scope'))
    return c.json({ ok: true })
  })
  app.get('/api/projects/:id/version/:rev', async (c) =>
    c.json(await db.snapshot(c.get('project'), Number(c.req.param('rev')))),
  )
  app.post('/api/projects/:id/save', async (c) => {
    const p = await db.save(c.get('project'), commitSchema.parse(await c.req.json()))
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
    running.set(key, p.id)
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const ctrl = new AbortController()
      stream.onAbort(() => ctrl.abort())
      const signal = AbortSignal.any([c.req.raw.signal, ctrl.signal])
      const pulse = setInterval(() => void stream.write(': ping\n\n').catch(() => ctrl.abort()), 10000)
      const recentSteps: string[] = []
      const send = async (msg: EventData) => {
        if (msg.type === 'step') {
          recentSteps.push(msg.text)
          if (recentSteps.length > config.stallThreshold * 2) recentSteps.shift()
        }
        await stream.writeSSE({ data: JSON.stringify(msg) })
      }
      try {
        const draft = await generate(p, input, signal, send, transport, {
          task,
          check: sessions.checker(scope, send),
        })
        signal.throwIfAborted()
        await send({ type: 'result', draft: { ...draft, replies: task.replies } })
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof Pause)
          await send({ type: 'paused', paused: sessions.pause(scope, task, e, recentSteps) })
        else
          await send({
            type: 'error',
            text: e instanceof ClientError ? e.message : '生成中断，请检查服务配置并重试。',
          })
      } finally {
        clearInterval(pulse)
        running.delete(key)
      }
    })
  })
  return app
}
