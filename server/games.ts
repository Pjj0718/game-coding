import { randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { build } from 'esbuild'
import { buildGame } from '../shared/game-build'
import { ManifestError } from '../shared/community'
import {
  gameTemplate,
  type GameBuild,
  type Game,
  type Release,
  type Player,
  type Project,
} from '../shared/model'
import { ClientError } from './storage'
import { example } from './templates'

const builtins = new Map<string, GameBuild>()
export function gameStore(query: <T>(q: SQL) => Promise<T[]>) {
  async function player(owner: string) {
    const [found] = await query<Player>(sql`SELECT id,nickname FROM game_players WHERE owner_key=${owner}`)
    if (found) return found
    const id = randomUUID()
    const [row] = await query<Player>(
      sql`INSERT INTO game_players(id,owner_key,nickname) VALUES(${id},${owner},${'玩家' + id.slice(0, 5)}) ON CONFLICT(owner_key) DO UPDATE SET owner_key=excluded.owner_key RETURNING id,nickname`,
    )
    return row
  }

  async function feed(viewer: string) {
    return query<Game>(sql`SELECT g.id,g.name,g.description,g.published,g.revision,g.active,
      g.aspect_ratio AS "aspectRatio",
      CASE WHEN g.author_id=${viewer} THEN g.project_id END AS "projectId",
      g.author_id AS "authorId", p.nickname AS author,
      f.player_id IS NOT NULL AS following,
      coalesce(a.liked,false) AS liked, coalesce(a.favorite,false) AS favorite, a.played,
      (SELECT count(*)::int FROM game_activity x WHERE x.game_id=g.id AND x.liked) AS likes
      FROM game_releases g JOIN game_players p ON g.author_id=p.id
      LEFT JOIN game_follows f ON f.author_id=g.author_id AND f.player_id=${viewer}
      LEFT JOIN game_activity a ON a.game_id=g.id AND a.player_id=${viewer}
      WHERE g.active OR g.author_id=${viewer}
      ORDER BY g.published DESC,g.id`)
  }

  async function publish(
    p: Project,
    viewer: string,
    form: Pick<Release, 'name' | 'description' | 'revision'> & { aspectRatio?: Release['aspectRatio'] },
  ) {
    if (!p.revision || p.revision !== form.revision)
      throw new ClientError('作品有新版本，请刷新后再发布。', 409)
    if (!p.aspectRatio && !form.aspectRatio) throw new ClientError('请先选择游戏比例。')
    const output = await buildGame(p.files, build).catch((error) => {
      if (error instanceof ManifestError) throw new ClientError(error.message)
      throw new ClientError('编译失败，请在预览中修复后再发布。')
    })
    // 编译后重新核对并锁定最新版本，避免并发保存后发布过期源码。
    // 仅旧版自适应应用可在首次发布时补选比例，与发布快照一并提交。
    const source = p.aspectRatio
      ? sql`SELECT id,revision,aspect_ratio FROM forma_projects
          WHERE id=${p.id} AND revision=${p.revision} AND aspect_ratio=${p.aspectRatio} FOR UPDATE`
      : sql`UPDATE forma_projects SET aspect_ratio=${form.aspectRatio}
          WHERE id=${p.id} AND revision=${p.revision} AND aspect_ratio IS NULL
          RETURNING id,revision,aspect_ratio`
    const [saved] = await query<Release>(sql`WITH selected AS (${source})
    INSERT INTO game_releases(id,project_id,author_id,name,description,revision,aspect_ratio,build,last_community)
    SELECT ${randomUUID()},id,${viewer},${form.name},${form.description},revision,aspect_ratio,${JSON.stringify(output)}::jsonb,${output.community ? JSON.stringify(output.community) : null}::jsonb FROM selected
    ON CONFLICT(project_id) DO UPDATE SET name=excluded.name,description=excluded.description,revision=excluded.revision,aspect_ratio=excluded.aspect_ratio,build=excluded.build,published=now(),active=true,
      last_community=coalesce(excluded.last_community,game_releases.last_community)
    WHERE excluded.last_community IS NULL OR game_releases.last_community IS NULL
      OR (excluded.last_community->>'season')::int > (game_releases.last_community->>'season')::int
      OR excluded.last_community @> game_releases.last_community
    RETURNING id,name,description,revision,active,aspect_ratio AS "aspectRatio"`)
    if (!saved)
      throw new ClientError(
        '请刷新确认作品版本。修改已有榜单或统计规则时，请在 platform.json 中递增 season。',
        409,
      )
    return saved
  }
  async function current(game: string) {
    const [row] = await query<{ revision: number; author: string }>(
      sql`SELECT revision,author_id AS author FROM game_releases WHERE id=${game} AND active`,
    )
    if (!row) throw new ClientError('游戏已下线或不存在。', 404)
    return row
  }
  async function play(game: string) {
    const [row] = await query<Pick<Release, 'revision' | 'aspectRatio'> & { build: GameBuild | null }>(
      sql`SELECT revision,aspect_ratio AS "aspectRatio",build FROM game_releases WHERE id=${game} AND active`,
    )
    if (!row) throw new ClientError('游戏已下线或不存在。', 404)
    if (row.build) return row
    const key = gameTemplate.parse(game)
    if (!builtins.has(key)) builtins.set(key, await buildGame(example(key).files, build))
    return { ...row, build: builtins.get(key)! }
  }
  async function activity(
    viewer: string,
    game: string,
    action: 'liked' | 'favorite' | 'played' | 'follow',
    value: boolean,
  ) {
    const row = await current(game)
    if (action === 'follow') {
      if (viewer === row.author) throw new ClientError('无法关注自己。')
      await query(
        value
          ? sql`INSERT INTO game_follows VALUES(${viewer},${row.author}) ON CONFLICT DO NOTHING`
          : sql`DELETE FROM game_follows WHERE player_id=${viewer} AND author_id=${row.author}`,
      )
    } else {
      const key = sql.identifier(action)
      await query(
        sql`INSERT INTO game_activity(game_id,player_id,${key}) VALUES(${game},${viewer},${action === 'played' ? sql`now()` : sql`${value}`}) ON CONFLICT(game_id,player_id) DO UPDATE SET ${key}=excluded.${key}`,
      )
    }
  }
  return {
    player,
    feed,
    publish,
    current,
    play,
    activity,
    rename: (viewer: string, name: string) =>
      query(sql`UPDATE game_players SET nickname=${name} WHERE id=${viewer}`),
    unpublish: (project: string, viewer: string) =>
      query(sql`UPDATE game_releases SET active=false WHERE project_id=${project} AND author_id=${viewer}`),
  }
}
