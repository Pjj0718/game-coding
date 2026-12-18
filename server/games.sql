-- 游戏平台的增量结构，先执行 schema.sql。保留旧项目、代码快照与创作预览数据。
-- owner_key 仅服务端持有。公开作者编号与浏览器会话分离。
CREATE TABLE IF NOT EXISTS game_players (
  id text PRIMARY KEY,
  owner_key text UNIQUE NOT NULL,
  nickname text NOT NULL
);

-- 一个项目对应一个稳定发布地址，更新不更换编号。内置作品由版本库提供源文件。
CREATE TABLE IF NOT EXISTS game_releases (
  id text PRIMARY KEY,
  project_id text UNIQUE REFERENCES forma_projects(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES game_players(id),
  name text NOT NULL,
  description text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  build jsonb,
  active boolean NOT NULL DEFAULT true,
  published timestamptz NOT NULL DEFAULT now(),
  CHECK (project_id IS NULL OR build IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS game_visible ON game_releases(active,published DESC);

-- 兼容旧库。已有版本的旧应用保留自适应预览。
ALTER TABLE forma_projects ADD COLUMN IF NOT EXISTS aspect_ratio text
  CHECK (aspect_ratio IN ('4:3','3:4','16:9','9:16'));
-- 发布时单独保存画面比例。旧版竖屏游戏按最接近原布局的 3:4 展示。
ALTER TABLE game_releases ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '3:4'
  CHECK (aspect_ratio IN ('4:3','3:4','16:9','9:16'));
UPDATE forma_projects p SET aspect_ratio=g.aspect_ratio FROM game_releases g
  WHERE p.id=g.project_id AND p.aspect_ratio IS NULL;
-- 仅为尚未选择比例、未生成首版的空白草稿补上默认值。
UPDATE forma_projects SET aspect_ratio='9:16' WHERE revision=0 AND aspect_ratio IS NULL;

-- 玩家只访问自己的游戏存档。字段、集合以及兼容性由每款游戏自行定义。
CREATE TABLE IF NOT EXISTS game_saves (
  id text PRIMARY KEY,
  game_id text NOT NULL REFERENCES game_releases(id) ON DELETE CASCADE,
  player_id text NOT NULL REFERENCES game_players(id),
  collection text NOT NULL,
  body jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_slot ON game_saves(game_id,player_id,collection,created DESC);

-- 关注跟随作者，喜欢、收藏与游玩时间跟随作品，重复请求不会重复计数。
CREATE TABLE IF NOT EXISTS game_follows (
  player_id text REFERENCES game_players(id),
  author_id text REFERENCES game_players(id),
  PRIMARY KEY(player_id,author_id),
  CHECK (player_id <> author_id)
);
CREATE TABLE IF NOT EXISTS game_activity (
  game_id text REFERENCES game_releases(id) ON DELETE CASCADE,
  player_id text REFERENCES game_players(id),
  liked boolean NOT NULL DEFAULT false,
  favorite boolean NOT NULL DEFAULT false,
  played timestamptz,
  PRIMARY KEY(game_id,player_id)
);
CREATE INDEX IF NOT EXISTS game_liked ON game_activity(game_id) WHERE liked;

-- 内置单人游戏供空工作区直接游玩，固定编号保证存档不随服务重启丢失。
INSERT INTO game_players(id,owner_key,nickname) VALUES
 ('luna','builtin-luna','月球汽水'), ('mori','builtin-mori','森野工作室'), ('mint','builtin-mint','薄荷糖')
 ON CONFLICT (id) DO NOTHING;
INSERT INTO game_releases(id,author_id,name,description,revision,published) VALUES
 ('jump','luna','星跃小兔','左右移动，踩着浮岛去收集星星吧！',1,'2025-01-03T00:00:00Z'),
 ('tide','mori','深海寻光','带小水母躲开海胆，收集海底的微光。',1,'2025-01-02T00:00:00Z'),
 ('pairs','mint','糖果翻翻','找出相同的糖果，用最少的步数通关。',1,'2025-01-01T00:00:00Z')
 ON CONFLICT (id) DO NOTHING;

-- 同步内置作品的设计比例，不覆盖创作者发布的作品。
UPDATE game_releases SET aspect_ratio='9:16' WHERE project_id IS NULL AND id='tide' AND aspect_ratio<>'9:16';
UPDATE game_releases SET aspect_ratio='4:3' WHERE project_id IS NULL AND id='pairs' AND aspect_ratio<>'4:3';
