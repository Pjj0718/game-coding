CREATE TABLE IF NOT EXISTS forma_projects (
  id text PRIMARY KEY,
  owner_key text NOT NULL,
  name text NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  updated timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS forma_owner ON forma_projects(owner_key,updated DESC);
-- 同一项目只保留一份未提交的工作草稿。停止时与对话一起写入，保存正式版本时在同一事务内清空。
-- 草稿含基线版本、任务编号、完整文件、计划与检查结果。旧项目默认为空，不改动已有版本和发布快照。
ALTER TABLE forma_projects ADD COLUMN IF NOT EXISTS agent_draft jsonb;
CREATE TABLE IF NOT EXISTS forma_versions (
  project_id text REFERENCES forma_projects(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  request text NOT NULL,
  summary text NOT NULL,
  mode text NOT NULL,
  files jsonb NOT NULL,
  actions jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,revision)
);
-- 版本按原始需求与后续问答分开保存，已有版本默认没有补充消息。重复执行不影响原数据。
ALTER TABLE forma_versions ADD COLUMN IF NOT EXISTS replies jsonb NOT NULL DEFAULT '[]'::jsonb;
-- 项目的 revision 始终指向最新保存的源码。旧版分支的 parent_revision 仅供差异对比。
-- 旧记录保留原值，读取时按原来的连续编号推断。重复执行不重写历史或游戏存档。
ALTER TABLE forma_versions ADD COLUMN IF NOT EXISTS parent_revision integer;
-- 旧工作台可能将编辑位置停在历史版本。仅校正落后的指针，保留所有快照、时间和发布记录。
UPDATE forma_projects AS p SET revision=latest.revision
FROM (SELECT project_id,MAX(revision) AS revision FROM forma_versions GROUP BY project_id) AS latest
WHERE p.id=latest.project_id AND p.revision<latest.revision;
CREATE TABLE IF NOT EXISTS forma_records (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES forma_projects(id) ON DELETE CASCADE,
  collection text NOT NULL,
  body jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS forma_data ON forma_records(project_id,collection,created DESC);
-- 已停止的对话保留需求、补充和操作，未完成的源码由项目的 agent_draft 单独保存。
-- revision 表示停止时所基于的版本，0 表示尚未完成第一版。项目删除后同步移除记录。
CREATE TABLE IF NOT EXISTS forma_stopped_tasks (
  project_id text NOT NULL REFERENCES forma_projects(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  revision integer NOT NULL,
  request text NOT NULL,
  replies jsonb NOT NULL,
  actions jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,run_id)
);
CREATE INDEX IF NOT EXISTS forma_stopped_by_project ON forma_stopped_tasks(project_id,created DESC);
-- 已保存的对话和停止记录共用顺序号，防止同一毫秒内的记录顺序颠倒。
-- 分开添加列与默认值，旧记录保留空值并沿用创建时间排序，重启不会改写历史。
CREATE SEQUENCE IF NOT EXISTS forma_conversation_order;
ALTER TABLE forma_versions ADD COLUMN IF NOT EXISTS chat_order bigint;
ALTER TABLE forma_versions ALTER COLUMN chat_order SET DEFAULT nextval('forma_conversation_order');
ALTER TABLE forma_stopped_tasks ADD COLUMN IF NOT EXISTS chat_order bigint;
ALTER TABLE forma_stopped_tasks ALTER COLUMN chat_order SET DEFAULT nextval('forma_conversation_order');
-- 普通对话和只读分析没有源码快照。revision 是问答所依据的版本，0 表示空白项目。
-- 与版本、停止记录共用排序序列。重复同步同一任务只保留一条，项目删除时一并清理。
CREATE TABLE IF NOT EXISTS forma_agent_answers (
  project_id text NOT NULL REFERENCES forma_projects(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  revision integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('chat','analysis')),
  request text NOT NULL,
  replies jsonb NOT NULL,
  answer text NOT NULL,
  actions jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  chat_order bigint NOT NULL DEFAULT nextval('forma_conversation_order'),
  PRIMARY KEY(project_id,run_id)
);
