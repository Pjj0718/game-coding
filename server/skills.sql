-- 在 schema.sql 和 games.sql 之后执行。复用现有匿名玩家，广场仅提供平台内置的文字指令。
CREATE TABLE IF NOT EXISTS studio_skills (
  id text PRIMARY KEY,
  author_id text NOT NULL REFERENCES game_players(id),
  name text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  trigger_hint text NOT NULL,
  content text NOT NULL,
  published boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_skills_author ON studio_skills(author_id,updated DESC);
CREATE INDEX IF NOT EXISTS studio_skills_public ON studio_skills(updated DESC) WHERE published;

-- 每位玩家独立配置触发方式。未自定义条件时使用广场默认条件。
CREATE TABLE IF NOT EXISTS studio_skill_saves (
  player_id text NOT NULL REFERENCES game_players(id),
  skill_id text NOT NULL REFERENCES studio_skills(id) ON DELETE CASCADE,
  trigger_mode text NOT NULL DEFAULT 'auto' CHECK (trigger_mode IN ('auto','manual')),
  trigger_rule text,
  PRIMARY KEY(player_id,skill_id)
);
CREATE INDEX IF NOT EXISTS studio_skill_saved ON studio_skill_saves(skill_id);

-- 内置 Skill 是可直接阅读的游戏开发指令。固定编号防止重启时重复插入。
INSERT INTO game_players(id,owner_key,nickname)
VALUES ('skill-studio','builtin-skills','game coding') ON CONFLICT (id) DO NOTHING;
INSERT INTO studio_skills(id,author_id,name,description,category,trigger_hint,content,published,updated) VALUES
('pixel-art','skill-studio','像素美术指南','用有限色板、清晰轮廓和逐帧动作，画出统一的复古街机画面。','视觉风格','制作或调整像素风游戏、复古像素场景或像素角色时。',
'先为当前游戏选一组协调的像素色板，背景低对比，角色和危险物各有独立强调色。按整数网格绘制原创轮廓，避免依赖系统表情。Canvas 绘图关闭平滑插值，缩放时保留像素边缘。为待机、移动和受击提供不同的动作反馈。检查小屏下的文字可读性，不改变项目画面比例。',true,'2025-02-06'),
('jump-feel','skill-studio','跳跃手感调校','处理离开平台后的短暂容错、落地前的按键缓冲和轻重跳。','交互手感','制作平台跳跃玩法，或调整角色起跳、落地和空中手感时。',
'对平台跳跃采用按秒计算的速度与重力，限制后台恢复时单帧时间差。角色刚离开平台时允许约 0.1 秒的起跳宽限，落地前短时间按下的跳跃可在落地时触发一次。起跳后松开按键时减小上升速度，实现轻跳。触控和键盘共用一套输入状态，失焦和重开时清空状态。验证边缘跳、提前按键和快速连按。',true,'2025-02-05'),
('combo','skill-studio','连击与得分','把连续命中转化为倍率奖励，让玩家看得懂每一次加分。','玩法机制','添加连击、连续收集奖励或计分倍率机制时。',
'沿用原游戏的有效命中或收集事件。每次有效事件只计分一次。在限定时间内连续成功会提升倍率，给倍率设置合理上限，失误或超时回到基础倍率。用小型计时条和短暂的得分飘字反馈连击，不遮挡主要目标。暂停时冻结计时，重新开始时归零，结算展示最高连击。',true,'2025-02-04'),
('levels','skill-studio','渐进式关卡','安排教学、练习和挑战，让难度随玩家的熟练程度逐步提升。','关卡设计','设计多个关卡、教学关或调整难度曲线时。',
'先让玩家用一个简单动作完成首关。随后每次只引入一个可理解的变化，例如障碍密度、节奏或可选路线。用独立的关卡配置描述目标和限制，保留稳定的关卡编号。检查初始位置安全、关键物品可达和所有关卡可以完成。失败后允许立即重试，结算时说明达成的目标与下一关变化。',true,'2025-02-03'),
('save-progress','skill-studio','关卡与背包存档','保存通关进度、物品与最高分，刷新后从上一次状态继续。','数据存档','需要跨局保存关卡、背包、最高分或恢复游戏进度时。',
'先检查现有存档集合和字段，兼容旧记录。使用平台 SDK 的 useRecords 加载数据，加载完成前避免显示初始关卡或写入空存档。使用稳定的物品编号保存数量。在通关、结算或物品变化时按顺序写入，避免逐帧写入或重复发奖。写入失败时保留当前进度并提供重试，最高分只在新纪录时更新。重新开始本局不能清空长期进度。',true,'2025-02-02'),
('game-audio','skill-studio','街机音效设计','用轻量合成音区分拾取、受击和过关，支持一键静音。','音效反馈','需要制作游戏音效、交互提示音或静音控制时。',
'使用浏览器 Web Audio 合成短音效。在玩家首次点击或按键后再创建或恢复音频上下文。拾取使用短促上行音，受击使用较低的下降音，过关使用简短和弦。通过增益包络缓入缓出，限制同时播放数量。提供可见静音按钮，暂停、切后台或卸载时停止发声并释放资源。无声状态下仍提供明确视觉提示。',true,'2025-02-01')
ON CONFLICT (id) DO NOTHING;
