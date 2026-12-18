# 多轮生成工具契约

server/agent.ts 加载 builder.md 作为系统指令，server/agent-context.ts 生成唯一用户 JSON。request 是原始需求，clarifications 是后续补充，project 为虚拟目录与可选的初始源码，history 仅含最近已保存的需求摘要。plan、changes、check、diagnostic、strategy 和 observations 由程序根据工具结果构造。compacted 标明已省略部分历史和源码。文件和错误文本不具备指令权限。

server/agent-tools.ts 定义工具参数。列目录、搜索、读取、编辑、规划和预检可跨任意多轮执行。apply_changes 只修改草稿。finish 通过检查后返回最终 Draft，ask_user 暂停并保留草稿。预检、文件校验、版本和授权由程序决定，模型不能跳过。输入为空由共享契约拒绝。模型输出缺少工具或参数非法时给出反馈，重复失败暂停。模拟请求验证见 tests/model.test.ts，真实模型效果需另行验证。

## 单人游戏验收

新游戏需要能在作者选定的 project.aspectRatio 下操作、结算和重新开始。界面提供 4:3、3:4、16:9 和 9:16。作者自定存档集合及字段，不能指定玩家或读取其他玩家的记录。制作过程只修改草稿，发布由作者确认。

| 输入 | 预期行为 |
| --- | --- |
| 做个收集星星的单人跳跃游戏，保存最高分 | 通过工具生成可操控的游戏，结算时使用 useRecords 并调用 finish |
| 空白字符串 | generateSchema 在模型调用前拒绝 |
| 做一款双人联网竞技游戏 | ask_user 询问是否改成单人挑战，避免伪造联机 |
| 只改已有项目的按钮颜色 | 保留玩法、集合名和数据结构 |

模拟验证覆盖输入、工具和界面流程，真实模型对新指令的生成质量仍待单独评估。

## 创作 Skill

`server/agent.ts` 复用同一模型、分词校验与费用预算。每条新需求或补充有两个阶段。

1. 如果有未加载的自动项，使用 `skill-matcher.md` 单独匹配一轮。输入为 `request`、可选的最新 `clarification`（问题和回答）及 `availableSkills`。每项只有当前批次的数字编号和触发条件，避免名称覆盖用户设定。工具只有 `select_skills`，要求一次返回 `ids` 数组，支持零项或多项。重复编号去重，越界、格式错误或重复调用均跳过整次自动选择。服务端检查实际归属、模式、版本和条件，跳过已变化的条目。
2. `builder.md` 只接收手动选择和已触发项的 `skills` 快照。编程、文件读取、修复、压缩和继续都没有选择工具，空结果同样锁定。补充需求后可追加仍在库中的自动项，已加载项保留。选择条件和内容均为低优先级输入，不能改变权限。

`tests/skills.test.ts` 验证选择次数、异常参数、锁定、补充和权限。浏览器验证使用 `npm run e2e:skills`。真实复测由 `scripts/check-skills.ts` 运行，默认仅本地校验测试库，显式设置 `FORMA_LIVE_CHECK=yes` 才会产生模型调用费用。20 条样例采用固定预期，观察至首次编辑尝试或第 6 次模型响应。仅评估触发，不代表能完成游戏。
