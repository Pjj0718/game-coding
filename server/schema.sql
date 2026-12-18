CREATE TABLE IF NOT EXISTS forma_projects (
  id text PRIMARY KEY,
  owner_key text NOT NULL,
  name text NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  updated timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS forma_owner ON forma_projects(owner_key,updated DESC);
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
CREATE TABLE IF NOT EXISTS forma_records (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES forma_projects(id) ON DELETE CASCADE,
  collection text NOT NULL,
  body jsonb NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS forma_data ON forma_records(project_id,collection,created DESC);
