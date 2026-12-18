-- 在 games.sql 后执行。可重复运行，不复制已有私人存档，也不补写虚构成绩。
-- 即使作品暂时取消榜单，也记住上一赛季的规则，防止改排序后混用旧成绩。
ALTER TABLE game_releases ADD COLUMN IF NOT EXISTS last_community jsonb;

-- 每个玩家在一款作品中保留最近一局。重新开始会替换旧凭据，重试结算不会累计两次。
CREATE TABLE IF NOT EXISTS game_rounds (
  game_id text NOT NULL REFERENCES game_releases(id) ON DELETE CASCADE,
  player_id text NOT NULL REFERENCES game_players(id),
  round_id uuid NOT NULL,
  revision integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  result jsonb,
  PRIMARY KEY (game_id,player_id)
);

-- 只保留各榜每人的最佳成绩，先达到相同成绩的玩家先展示。昵称从玩家表读取。
CREATE TABLE IF NOT EXISTS game_scores (
  game_id text NOT NULL REFERENCES game_releases(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season > 0),
  board text NOT NULL,
  player_id text NOT NULL REFERENCES game_players(id),
  score integer NOT NULL CHECK (score >= 0),
  achieved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (game_id,season,board,player_id)
);
CREATE INDEX IF NOT EXISTS game_board_scores ON game_scores(game_id,season,board,score,achieved_at);

-- 每人每项一行。次数和数值按局累计，人数项每人最多贡献一次。接口只返回合计。
CREATE TABLE IF NOT EXISTS game_stats (
  game_id text NOT NULL REFERENCES game_releases(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season > 0),
  metric text NOT NULL,
  player_id text NOT NULL REFERENCES game_players(id),
  amount bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (game_id,season,metric,player_id)
);
