import { randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import {
  emptyCommunity,
  invalidResult,
  rankingSize,
  type CommunityRequest,
  type CommunityRules,
  type Settlement,
} from '../shared/community'
import { gameTemplate } from '../shared/model'
import { ClientError } from './storage'
import { builtinRules } from './templates'

type Query = <T>(statement: SQL) => Promise<T[]>
type Scope = { game: string; player: string; revision: number }

async function settle(query: Query, scope: Scope, rules: CommunityRules, request: Settlement) {
  const { game, player, revision } = scope
  const { roundId, scores = {}, stats = {} } = request
  const result = JSON.stringify({ scores, stats })
  // 同一局的结算串行化。成功后允许原样重试，换一份分数重放则拒绝。
  const [round] = await query<{ elapsed: number; submitted: boolean; same: boolean }>(sql`
    SELECT (extract(epoch from (clock_timestamp()-started_at))*1000)::float8 AS elapsed,
      result IS NOT NULL AS submitted, result=${result}::jsonb AS same
    FROM game_rounds WHERE game_id=${game} AND player_id=${player}
      AND revision=${revision} AND round_id=${roundId} FOR UPDATE`)
  if (!round) throw new ClientError('对局无效或已开始新一局', 409)
  if (round.same) return
  if (round.submitted) throw new ClientError('本局已结算', 409)
  const problem = invalidResult(rules, request, round.elapsed)
  if (problem) throw new ClientError(problem)
  for (const [key, score] of Object.entries(scores)) {
    const better =
      rules.boards[key].order === 'asc'
        ? sql`excluded.score<game_scores.score`
        : sql`excluded.score>game_scores.score`
    await query(sql`INSERT INTO game_scores(game_id,season,board,player_id,score)
      VALUES(${game},${rules.season},${key},${player},${score})
      ON CONFLICT(game_id,season,board,player_id) DO UPDATE
      SET score=excluded.score,achieved_at=clock_timestamp() WHERE ${better}`)
  }
  for (const [key, amount] of Object.entries(stats)) {
    const onConflict =
      rules.stats[key].type === 'players'
        ? sql`DO NOTHING`
        : sql`DO UPDATE SET amount=game_stats.amount+excluded.amount`
    await query(sql`INSERT INTO game_stats(game_id,season,metric,player_id,amount)
      VALUES(${game},${rules.season},${key},${player},${amount})
      ON CONFLICT(game_id,season,metric,player_id) ${onConflict}`)
  }
  await query(
    sql`UPDATE game_rounds SET result=${result}::jsonb WHERE game_id=${game} AND player_id=${player}`,
  )
}

type Standing = {
  board: string
  score: number
  nickname: string
  mine: boolean
  place: number
  slot: number
  participants: number
}
async function standings(query: Query, { game, player }: Scope, rules: CommunityRules) {
  const data = emptyCommunity(rules, false)
  // 以单条查询获取榜单和合计，避免并发结算时两个视图读到不同快照。
  const [summary] = await query<{ rows: Standing[]; totals: Record<string, number> }>(sql`
    WITH scores AS (
      SELECT board,player_id,score,achieved_at,
        CASE WHEN (${JSON.stringify(rules.boards)}::jsonb->board->>'order')='asc' THEN score ELSE -score END AS sort_key
      FROM game_scores WHERE game_id=${game} AND season=${rules.season}
    ), ranked AS (
      SELECT board,score,player_id,player_id=${player} AS mine,
        rank() OVER (PARTITION BY board ORDER BY sort_key) AS place,
        row_number() OVER (PARTITION BY board ORDER BY sort_key,achieved_at,player_id) AS slot,
        count(*) OVER (PARTITION BY board) AS participants FROM scores
    ), visible AS (
      SELECT board,score,nickname,mine,place,slot,participants
      FROM ranked JOIN game_players ON game_players.id=ranked.player_id
      WHERE slot<=${rankingSize} OR mine
    ), metrics AS (
      SELECT metric,sum(amount) AS total FROM game_stats
      WHERE game_id=${game} AND season=${rules.season} GROUP BY metric
    )
    SELECT coalesce((SELECT jsonb_agg(visible ORDER BY board,slot) FROM visible),'[]') AS rows,
      coalesce((SELECT jsonb_object_agg(metric,total) FROM metrics),'{}') AS totals`)
  for (const { board: key, score, nickname, mine, place, slot, participants } of summary.rows) {
    const board = data.boards[key]
    board.totalPlayers = participants
    if (mine) {
      board.myRank = place
      board.myScore = score
    }
    if (slot <= rankingSize) board.rankings.push({ rank: place, score, nickname, isMe: mine })
  }
  Object.assign(data.totals, summary.totals)
  return data
}

// 调用方提供事务。发布、下线与结算互斥，成绩、统计和已结算标记一起提交。
export async function community(query: Query, scope: Scope, request: CommunityRequest) {
  const { game, player, revision } = scope
  const [release] = await query<{ revision: number; builtin: boolean; rules: CommunityRules | null }>(sql`
    SELECT revision,project_id IS NULL AS builtin,build->'community' AS rules
    FROM game_releases WHERE id=${game} AND active FOR SHARE`)
  if (!release) throw new ClientError('游戏已下线或不存在。', 404)
  if (release.revision !== revision) throw new ClientError('游戏已更新，请重新打开。', 409)
  const rules = release.builtin ? builtinRules(gameTemplate.parse(game)) : release.rules
  if (!rules) throw new ClientError('游戏未声明排行榜或公共统计，请检查 platform.json。', 400)
  if (request.op === 'start') {
    const roundId = randomUUID()
    await query(sql`INSERT INTO game_rounds(game_id,player_id,revision,round_id)
      VALUES(${game},${player},${revision},${roundId})
      ON CONFLICT(game_id,player_id) DO UPDATE SET revision=excluded.revision,
      round_id=excluded.round_id,started_at=clock_timestamp(),result=NULL`)
    return { roundId }
  }
  if (request.op === 'finish') await settle(query, scope, rules, request)
  return standings(query, scope, rules)
}
