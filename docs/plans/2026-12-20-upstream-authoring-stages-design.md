# 上游创作阶段（bible / outline / beats / choices + lookup_wst_prompt）—— 设计（2026-12-20）

**状态：** 已实现。

本文件有两个作用，合二为一：

1. **工作设计** —— 补上小说写作的上游四阶段（世界观 / 政治 / 人物、大纲、细纲、套路与剧情选择）
   和 `lookup_wst_prompt` 工具，让本项目能依据它直接展开工作。
2. **约定吸收** —— 把 `ai-video-factory` 的六条工程最佳实践（§2）落成本项目的可执行约定。

来源与对应关系：

- 上游缺口与语料清单：`ai-video-factory/docs/plans/2026-12-20-novel-writing-design.md` §1–§2、§5.1
- 两仓分工与视频端接口：同文件 §4、§5.2
- 本项目的现状基线：`AGENTS.md`、`CONTEXT.md`、`.planning/STATE.md`、`docs/adr/0001–0013`

> **与本仓既有文档的关系**：本文件是**里程碑级设计**，不是 ADR。
> ADR 是**追加式**的（`docs/README.md`：「ADRs are append-only — never edit an issued ADR」）。
> 本设计里需要锁定的决策列在 §11，落成时另写 `docs/adr/0014-*.md`。
> `.planning/STATE.md` 在开工时更新（该文件当前有未提交改动，本设计不代改）。

---

## 0. 结论先行

**做什么**：在 pi-novel-scribe 内新增四个上游阶段 —— `/novel bible`（世界观·政治·人物）、
`/novel outline`（大纲）、`/novel beats`（细纲）、`/novel choices`（套路与剧情选择），
以及 `lookup_wst_prompt` 工具（ADR-0013 §6 已登记的 β-2）。

**不做什么**：不重建写作管线（已存在）；不在 ai-video-factory 里造第二套小说系统；
不把上游产物塞进 canon 流程（它们是 authored state，不是 canon）。

**依据**：wst 语料已齐备（`writing_patterns` 338 / `character_templates` 49 / `story_lines` 13 /
`scene_templates` 30 / `prompts` 26），本项目的 `wiki_search` 已经在读同一份语料
（ADR-0006 / ADR-0008），缺的只是「阶段」这一层。

**规模**：S–M（4 个新阶段 + 1 个新工具 + 6 条约定）。测试基线 390/390（2026-12-20 实测，34 个
测试文件），完工时不得低于该数。

---

## 1. 边界

**本设计负责**

- 四个上游阶段的命令、产物、门禁、提示词来源，以及 `lookup_wst_prompt` 工具。
- 上游与既有章节级管线的衔接，仅限两处：`delegate_to_planner` 的上游门禁与上下文
  （大纲 / 细纲），`delegate_to_writer` 的上下文（bible 摘要、本章拍表、recap）与 recap 追加。
- 从 ai-video-factory 吸收的六条约定（§2）。

**本设计不负责**

- ai-video-factory 侧的 `video novel-story` 桥接命令（在那个仓库实现，本设计只定契约，§8）。
- Critic / Continuity 的改动（v0.5 里程碑不动；`arc.yaml` 的 stage 校验作为 v0.5 后续补上，见 §12）。
- canon 模型的任何改动（ADR-0002 不动）。
- wst 仓库的任何改动——**只读**。

**跨仓硬约束**：ai-video-factory 不得复制 wst 语料进自己的仓库；本项目不得复制 wst 语料进
`prompts/`。语料只有一份，两个仓库都通过只读路径读它。

---

## 2. 从 ai-video-factory 吸收的六条约定

每条给出：**那边怎么做的（可核对的文件路径）→ 这边现状 → 落法 → 验证**。

### P1 — 计划目录 + 索引 + 状态行

- **那边**：`docs/plans/YYYY-MM-DD-<topic>-design.md`，首行 `**状态：** 已实现 | 设计待评审`；
  配套 `docs/plans/index.md` 索引表（里程碑 / 状态 / 入口 / 摘要）。
- **这边现状**：`docs/adr/`（append-only）+ `pi-novel-architecture-review.md`（spec）+
  `.planning/STATE.md`（里程碑追踪）。**缺**里程碑级设计文档的落脚点与索引。
- **落法**：新建 `docs/plans/`，沿用 `YYYY-MM-DD-<topic>-design.md` 命名与 `index.md` 索引。
  本文件是第一条。
- **验证**：`docs/README.md` 的文档索引里出现 `plans/` 一节；`docs/plans/index.md` 能列出本文件。

### P2 — 提示词是数据，不是散文；孤儿提示词在 CI 就炸

- **那边**：`packages/prompts/prompts/*.md` + `loadPrompt(name)` 加载器；
  `packages/cli/src/prompt-registry.test.ts` 断言「已加载的名字集合 == 磁盘上的 `.md` 集合」。
  该测试的注释写明了它同时堵住两个方向：新增但无人加载（孤儿）、删除但仍被引用（导入即抛）。
  结构化提示文件（`image-styles.yaml`、`music.json`）另有一条显式清单断言。
- **这边现状**：`prompts/*.md` + `prompts/zh/*.md` 共 10 个文件。
  `tests/prompts.test.ts` 已覆盖**缺失方向**——它遍历 `AGENTS × {en,zh}` 逐个 `readFileSync`，
  删掉任一文件测试即红。**未覆盖多余方向**——`prompts/` 里多出一个不对应任何 agent 的 `.md`
  （比如 `prompts/draft.md`），没有任何测试会失败，那个文件会静默躺着、永远不被加载。
- **落法**：`extensions/i18n/prompts.ts` 导出 `AGENT_NAMES`（当前是私有 const，
  `tests/prompts.test.ts` 手工镜像了它），并新增 `STAGE_NAMES = ["bible", "outline", "beats", "choices"]`、
  `loadStagePrompt(stage, lang)`（读 `prompts/stages/<stage>.md` 与 `prompts/zh/stages/<stage>.md`）。
  新增 `tests/prompt-registry.test.ts`：
  1. 断言 `prompts/*.md` **恰好** = `{agent}.md` × `AGENT_NAMES`；
  2. 断言 `prompts/stages/*.md` **恰好** = `{stage}.md` × `STAGE_NAMES`；
  3. 断言 `prompts/zh/` 与 `prompts/zh/stages/` 同上；
  4. 断言每个名字都能被 loader 取到（loader 抛错即失败）。
  该测试排在四个阶段步骤之后（§9 步骤 6），保证落地时文件已全部存在、该步就是绿的。
- **验证**：`npx vitest run tests/prompt-registry.test.ts` 通过；在 `prompts/` 或 `prompts/stages/`
  放一个没人用的 `.md` → 测试红；删掉 → 绿。

### P3 — 两层评测：结构层常跑，judge 层用**不同** provider

- **那边**：`packages/prompts/evals/<agent>/<case>.yaml`（`input` + `expects` 轴 + `provenance` +
  `recorded` 分数）+ `__snapshots__/<case>.envelope.yaml`（每条 message 的 `bytes` /
  `content_sha256` / 结构块清单）。`report.yaml` 汇总每例的 `prompt_hash` + `structural` + `judged`。
  两个入口：`prompts eval --offline`（只跑结构层，CI-safe，永远跑）与 `prompts eval --judge glm`
  （judge 层）。**关键规则**：judge provider ≠ 生成 provider——同一模型自评不算验证。
  判分失败（judge 少返回一个轴、返回非 JSON）一律报错，**绝不读成 pass**。
- **这边现状**：`tests/embedding-eval.test.ts` 有 15 条固定 ground truth 测检索精度；
  `tests/prompts.test.ts` 有结构不变量。**缺**「prompt 改动的行为层回归」。
- **落法**：
  1. 数据：`evals/<agent>/<case>.yaml` + `evals/<agent>/__snapshots__/<case>.envelope.yaml`；
  2. 运行器：`scripts/prompt-eval.ts`，`package.json` 增加 `eval`（结构层，比对快照里的
     `content_sha256`，不调模型）与 `eval:judge`；
  3. judge 层必须显式传 `--judge <provider>` 与 `--generator <provider>`，两者相同则报错退出；
  4. judge 缺轴、非 JSON 或解析失败 → 抛错退出，不降级为 pass（照抄那边的行为）。
- **验证**：改一个 prompt 的正文 → `npm run eval` 红（指纹变了）；judge 层缺轴 → 抛错；
  `--judge` 与 `--generator` 相同 → 报错退出。

### P4 — 人审门禁 = 文件 + 命令，且拦在**花钱之前**

- **那边**：门禁落成 `checkpoints/<stage>.yaml`（如 `visuals.yaml`）；
  `enforceProductionGates()` **fail closed**——读不到存储就当「可能是小说」而拦下；
  返回 exit code **2**，语义是「等人工动作，本次没花钱」。
- **这边现状**：Canon Change 的 `.yaml.draft` → `$EDITOR` → 保存=批准 / 无改动=照批 / 不保存=回滚
  （Q8 / `extensions/editor/gate.ts`），`canon_approve` 已接门禁。**缺**：
  上游阶段的门禁形态没定义；「花钱之前拦」的语义没推广。
- **落法**：
  1. 上游四个阶段复用 `extensions/editor/gate.ts` 的 `openApprovalGate()` 原语，不另造审批流，
     也不复用 `canon_approve`（该工具绑定 `state/canon-changes/*.yaml.draft` 与 `applyCanonChange`）。
     草稿后缀跟随产物类型：Markdown 用 `<artifact>.md.draft`（`world.md.draft`、`outline.md.draft`、
     `chapter-NNNN.md.draft`），YAML 用 `<artifact>.yaml.draft`。保存=批准，去掉 `.draft` 成为定稿；
     无改动=照批；不保存=删除草稿并回滚。
  2. 阶段前置门禁：`/novel outline` 要求 bible 已定稿（`world/world.md`、`world/politics.md`、
     `characters/*/profile.yaml` 存在且无 `.draft`）；`/novel beats` 要求 `story/outline.md` 已定稿；
     `/novel choices` 只要求 `story/premise.md` 存在。前置缺失时命令报错并指出缺哪个文件。
  3. 章节规划门禁只在一本书启用上游阶段时生效，判据是 `story/beats/` 存在。启用后，
     `delegate_to_planner` 对每个目标章要求 `story/beats/chapter-NNNN.md` 已定稿；`chapters > 1`
     还要求 `story/outline.md` 已定稿。未启用时保持现状（现有 demo 与测试不受影响）。
- **验证**：未过前置门禁调用 `/novel outline` → 报错并指出缺 bible 定稿文件；启用上游的仓库里，
  缺拍表时调用 `delegate_to_planner` → 拦下；未启用上游的仓库（如 `examples/novel-scribe-demo/`）→ 放行。

### P5 — 离线可跑：mock provider 是一等公民

- **那边**：`config/llm.yaml` 里 `mock` 是一等 provider（`default: mock`, `fallback: {}`），
  `make` / `visuals` / `character` 都支持 `--provider mock`；`npm test` 全程不碰真模型。
- **这边现状**：`tests/_helpers/fakePi.ts` 捕获注册的工具 + mock `ModelRegistry`；
  `tests/smoke.test.ts` 离线跑通 planner→writer→critic。**缺**：上游阶段的离线 fixture。
- **落法**：新增 `tests/_helpers/upstreamFixture.ts`——一份最小 novel repo fixture
  （`world/`、`story/`、`characters/`）+ 一个记录调用序列的假 LLM；
  用它离线跑通 bible → outline → beats → choices 全链，并断言「未过门禁时后续阶段被拦」。
- **验证**：`npx vitest run tests/upstream.test.ts` 全绿且零网络调用。

### P6 — 域语言条目格式：Term / _Avoid_ / Relationships / Example dialogue / Flagged ambiguities

- **那边**：`CONTEXT.md` 每个词条带 `_Avoid_`（反义说法，防漂移）、`Relationships`、
  多角色 `Example dialogue`、`Flagged ambiguities` 段。
- **这边现状**：`CONTEXT.md` 有 16 个锁定词条，但写成散文段落，没有 `_Avoid_` 反义、没有对话示例、
  没有歧义清单。
- **落法**：**新增**上游相关词条时按上面的格式写（`_Avoid_` 尤其重要——它是防术语漂移的唯一手段）。
  **不重写**已有的 16 条：那是独立的一次整理，不塞进本里程碑。
- **验证**：`CONTEXT.md` 新增词条每条都有 `_Avoid_` 行；`docs/README.md` 的词条计数同步更新。

---

## 3. 语料供给（wst，只读）

| 表 | 行数 | 供给哪个阶段 |
| --- | --- | --- |
| `writing_patterns` | 338 | `/novel choices`（套路）。全部 `language='zh'`；`genre` / `tags` / `suitable_scenes` 在 `usage_rules` JSON 数组里，快照表没有对应列（用 `json_extract`），英文书无此来源 |
| `character_templates` | 49 | `/novel bible`（人物）。韩信、曹操、唐僧、林黛玉、基督山伯爵……每条含原型 / 驱动力 / 心理张力 / 语言模式 / 成长弧。`language_code` 不可靠（48 行标 `en`、1 行标 `zh`，内容都是中文）；按内容处理，不按该列过滤 |
| `story_lines` | 13 | `/novel outline`（结构）、`/novel beats`（拍表）、`/novel choices`（剧情结构）。6 `en` + 7 `zh`，同一结构有两种语言行，先按语言去重 |
| `scene_templates` | 30 | `/novel bible`（场景）。无 category 列；9 条物理场景，21 条历史 / 军事 / 政治场景；`scene_synopses` 30/30 为空，内容读 `scene_summaries` |
| `prompts` | 26 | `lookup_wst_prompt` 的数据源；16 个键，Snowflake 系列 6 个键；部分键只有单语（`system.qa.autogen`、`system.qa.direct`、`system.snowflake.expanded_synopsis`、`system.snowflake_paragraph` 仅 `en`；`system.snowflake.refine_paragraph` 与拼写键 `system.snowflake.expanded_sysnopsis` 仅 `zh`） |

**已验证的事实**（决定了下面的设计形状）：

- 快照 `scribe-2026-08-07-authorconsole-restore.db` 与活库 `.scribe/scribe.db` 的 5 张语料表
  **内容逐行相同**（2026-12-20 实测；活库 `writing_patterns` 多了 `tags` / `genre` /
  `suitable_scenes` 三个生成列，快照没有，因此代码按 `usage_rules` 解析）——无语料漂移，继续用快照。
- `prompts` 表每行的结构是「身份 → 硬约束 → 目标 → 流程 → 输出 schema → 示例」，
  输出是**可解析 JSON**：`status` / `critique` / `question` / `suggestions[3]` / `refined_summary`。
  `suggestions` 三选项 = 天然的「AI 提 3 案、人删到剩 1 案」。
- `scene_templates.scene_synopses` 30/30 为空（不是「大量为空」），内容在 `scene_summaries`。
  取内容一律读 `summaries`。
- `archetypes` 不在 DB 里，是 wst 仓库文件 `data/archetypes/<lang>/*.yaml`；`resolveWikiDbPath()`
  只解析 DB，不解析这个目录。且 `zh-CN` / `zh-TW` 两份 `core_traits` **仍是英文原文**。
  本里程碑**不接 archetype**（见 §11 缺口）。

---

## 4. 上游四阶段

### 4.0 共同约定

- **每个阶段 = AI 起草 → 人审（同一门禁）→ 定稿**。AI 不直接落定稿；草稿与 promote / rollback 规则见 P4。
- **输入起点**：`<novelRepo>/story/premise.md`（作者写的一段话梗概；缺失时可用
  `/novel outline --premise "..."` 创建）。四个阶段都读它，不依赖全书正文。
- **每个阶段的调用上下文有界**：语料引用（top-N）+ 本书已定稿的 bible 摘要 + 上游阶段产物 +
  上一阶段结尾。**全书正文永不进上下文**。
- **每个阶段产物记录 `template_refs`**（表名 + id + 怎么用），沿用 Q22 的既有形状
  （`TemplateRef`：`table` / `id` / `how_used`）。Markdown 产物写在 frontmatter 的 `template_refs:` 键；
  YAML 产物写在顶层 `template_refs:`。可追溯 = 可审。
- **每个阶段可独立重跑**：重跑只覆盖本阶段的 `.draft`，不动已定稿产物。
- **阶段提示词本地存放**：`prompts/stages/<stage>.md`（en）与 `prompts/zh/stages/<stage>.md`（zh），
  沿用 v0.4 八小节结构。需要 wst 已有提示词时（outline 的 `system.snowflake_page`）运行时调
  `lookup_wst_prompt`；查不到（`found: false`）时继续用本地阶段提示词并附警告，不抛错。

### 4.1 `/novel bible` —— 世界观 · 政治 · 人物

**产出**

| 文件 | 内容 | 语料来源 |
| --- | --- | --- |
| `world/world.md` | 物理规则、地理、时代、感官基调 | `scene_templates` 物理场景 9 条（南极、冥王星、侏罗纪丛林、三叠纪地球、寒武纪地球、马里亚纳海沟底、珠峰顶、泰坦尼克号、丧尸围城；按标题 / 主题筛选，无 category 列） |
| `world/politics.md` | 政体、权力结构、稳定性与崩溃条件 | `scene_templates` 历史 / 军事 / 政治场景 21 条（王安石变法、庆历新政、汉武帝巫蛊之乱、开元盛世、玄武门之变、鸿门宴、辽沈 / 淮海战役、2010 与 1990 年代改革开放等）；政体模板库中 0 条，需新造 |
| `characters/<id>/profile.yaml` | 沿用既有 schema（`id` / `name` / `aliases` / `pronouns` / `role` / `voice` / `psychology` / `backstory`） | `character_templates` 49 条（内容中文；不按 `language_code` 过滤） |
| `characters/<id>/arc.yaml` | **成长弧线**：起点 → 成长节拍 → 终点 | `character_templates` 的弧线段（本里程碑不接 `archetypes`） |

**三次独立调用**（world / politics / characters 互不污染，各自带自己的 `wikiReferences`）。
人物卡的生成公式：

```
人物卡 = character_templates 条目（原型 + 驱动力 + 心理张力 + 语言模式）
       + 本书 world.md / politics.md 的约束
       + 本书 story/premise.md 的约束
```

`arc.yaml` 独立于 `profile.yaml`：`profile.yaml` 是**静态人设**（既有 schema，不动），
`arc.yaml` 是**动态弧线**（会被章节推进更新）。本里程碑只产出 `arc.yaml`，
Continuity 读取它留到后续里程碑（§12）。

**注意**：`psychology.blind_spots` / `dominant_emotion` 已在既有 schema 里；
`arc.yaml` 不重复它们，只写**推进状态**（`stage` / `beats[]` / `current`）。

**world-truth.yaml 落库**：`world/world.md` 与 `world/politics.md` 定稿后，`/novel bible` 生成
`state/world-truth.yaml.draft`，只列可被违反的事实条目（不含氛围描写），走同一门禁：
保存=批准并写入 `state/world-truth.yaml`；无改动=照批；不保存=删除草稿并回滚。
`world/*.md` 保留叙事性描述，`world-truth.yaml` 只保留事实条目，两者不是同一份内容的拷贝。

**提示词来源**：`prompts` 表没有 bible 键 → 使用本地 `prompts/stages/bible.md`（zh 镜像）。

### 4.2 `/novel outline` —— 大纲

**产出**：`story/outline.md`（段落级大纲）+ 更新 `story/story-lines.yaml`（既有 schema，不动字段）。

**流程**

1. 人（或 Director）从 `story_lines` 按当前语言过滤后的结构里**选一个结构模板**
   （同一结构有 en / zh 两行，当前语言 6–7 个；三幕式 / 英雄之旅 12 阶段 / Save the Cat 15 拍 /
   起承转合 / 丹·哈蒙 8 步 / 费希特曲线 / 内在觉醒型…）。选择方式：命令参数 `--structure <id>`；
   未指定时取当前语言的第一条并在输出里提示。
2. `lookup_wst_prompt("system.snowflake_page")` 取提示词（zh 版 1248 字符），把
   `story/premise.md` 的梗概展开成 3–5 段；每段标注主要人物 + 该段的目标 + 冲突中的作用 + 弧线推进方向。
3. 段落 → 具名 story line（`bright` / `dark` / `subplot` / `red-herring`）写入 `story-lines.yaml`。

**提示词来源**：`prompts` 表的 `system.snowflake_page` **不复制进 `prompts/`**——运行时查表；
`found: false`（键缺失或 DB 不可达）时用本地 `prompts/stages/outline.md` 继续并附警告。

### 4.3 `/novel beats` —— 细纲

**产出**：`story/beats/chapter-NNNN.md`（4 位数字，与 `chapters/NNNN.md` 一致），每章一份拍表。

**内容**：章节目标、冲突、出场人物、节拍列表、承接的 story line、埋点/回收点。
节拍表的骨架取自 `story_lines` 的拍表段（三幕式精细节拍 / Save the Cat 15 拍），
场景骨架取自 `scene_templates`。

**门禁**：启用上游（存在 `story/beats/`）的仓库里，该章拍表定稿后才允许 `delegate_to_planner`
写该章（细则见 P4 第 3 条）。未启用上游的仓库不受影响。

### 4.4 `/novel choices` —— 套路与剧情选择

**产出**：`story/choices/tropes.yaml`（本书选用的套路）+ `story/choices/plot.yaml`（剧情结构选择）。

**流程**（每一项）

1. 筛：`writing_patterns` 338 条（全是 `zh`）用 `json_extract(usage_rules, '$.genre')` /
   `'$.tags'` 过滤 → 取 top-N 候选。英文书没有 pattern 来源，跳过筛选并允许空结果。
2. 提：AI 对每个候选给出**2–3 个具体化方案**（不是把原条目丢回去），
   每个方案带「为什么适合本书」+「风险」。
3. 拍：人删到剩一案 → 写入 yaml（带 `chosen` / `alternatives` / `rationale` / `template_ref`）。

**提示词来源**：本地 `prompts/stages/choices.md`（`prompts` 表没有 choices 键）。

**形态来源**：snowflake 提示词的 `suggestions` 三选项 + `status: refining | refined` JSON，
与本项目既有的 `.yaml.draft` 门禁完全同构。

**`writing_patterns` 已在 Critic 里以 `pattern_ref` 形式被引用**（ADR-0008）——
`/novel choices` 是把它从「事后引用」升级为「事前选定」。

### 4.5 `lookup_wst_prompt(prompt_key, language)` 工具

ADR-0013 §6 β-2 已登记，本次落地。

```ts
// 入参
{ prompt_key: string; language?: "en" | "zh" }
// 返回（判别联合）
type LookupWstPromptResult =
  | { found: true; prompt_key: string; language: "en" | "zh"; content: string; source: string }
  | { found: false; reason: "missing_key" | "db_unavailable"; available_keys: readonly string[] }
```

- **来源**：`extensions/wiki/db.ts` 的 `resolveWikiDbPath()` 解析出的 DB 的 `prompts` 表；
  `source` 返回解析出的 DB 绝对路径。
- **软失败**（ADR-0013 §6 g2）：两种情况都不抛错。键不存在时返回
  `{ found: false, reason: "missing_key", available_keys }`（`available_keys` 来自 DB 的
  `distinct prompt_key`，不硬编码）；DB 文件缺失或打不开时返回
  `{ found: false, reason: "db_unavailable", available_keys: [] }`。
- **语言回落**：先取请求语言；该行缺失时取另一语言；都没有才返回 `missing_key`，最终回落方向为
  `en`（符合 ADR-0007）。返回值里的 `language` 是实际取到的语言。
- **用法边界**：只用于**已经存在于 wst 的键**（16 个键里的 snowflake 系列、`character.convert`、
  `scene.convert`、`pattern.improve`、`story_line.improve`、QA）。四个上游阶段各有本地
  Markdown 阶段提示词（`prompts/stages/<stage>.md`，八小节结构）；outline 额外把
  `system.snowflake_page` 作为运行时输入，查询失败时回落到本地阶段提示词并附警告。

**为什么不把 26 条全搬进 `prompts/`**：ADR-0013 §3 已定「Markdown 是单一来源，不做
`prompt_key → Markdown` 映射层」（避免 wst 改名即失效 + 内容重复）。运行时查表保持这条。

**为什么不只靠运行时查表**：bible / beats / choices 在 wst 里没有对应键，必须本地写；
outline 的运行时查表失败时也要能继续，因此四个阶段都有本地阶段提示词。

---

## 5. novel repo 产物布局

```text
<novelRepo>/
├── world/                          # 新增
│   ├── world.md                    #   物理 · 地理 · 时代（人审定稿）
│   └── politics.md                 #   政体 · 权力结构（人审定稿）
├── story/
│   ├── premise.md                  # 新增：一句话 / 一段话梗概（作者写，上游输入）
│   ├── story-lines.yaml            # 既有 schema（字段不动）
│   ├── outline.md                  # 新增：段落级大纲
│   ├── beats/chapter-NNNN.md       # 新增：章节拍表
│   ├── choices/                    # 新增
│   │   ├── tropes.yaml             #   套路拍板结果
│   │   └── plot.yaml               #   剧情结构拍板结果
│   ├── foreshadowing.yaml          # 既有
│   ├── unresolved-threads.yaml     # 既有
│   └── timeline.yaml               # 既有
├── characters/<id>/
│   ├── profile.yaml                # 既有 schema（字段不动）
│   └── arc.yaml                    # 新增：成长弧线
├── chapters/NNNN.md                # 既有
└── state/
    ├── character-beliefs.yaml       # 既有（派生）
    └── world-truth.yaml             # 既有（authored）——与 world/ 的关系见下
```

**`world/` vs `state/world-truth.yaml` 的关系**（必须先讲清，否则会造两份世界观）：

- `state/world-truth.yaml` 是**世界真相的权威声明**（既有 Q3 概念），供 Continuity 校验一致性。
- `world/world.md` / `world/politics.md` 是**创作期的设定文档**（可读、可讨论、给人看）。
- 二者的关系：`world/world.md` 是 `world-truth.yaml` 的**来源**，不是副本。
  `/novel bible` 在 `world.md` / `politics.md` 定稿后生成 `state/world-truth.yaml.draft`，
  走同一门禁，保存=批准后写入 `world-truth.yaml`（细则见 §4.1）；
  `world.md` 保留叙事性描述（气氛、地貌、时代质感），`world-truth.yaml` 只保留可被违反的事实条目。
  **不要**把两者做成同一份内容的两处拷贝。

---

## 6. 方案取舍

### 取舍 A：上游阶段放在哪

| | Option A1：在 pi-novel-scribe 加四个阶段与工具 | Option A2：在 ai-video-factory 建 `video novel` CLI |
| --- | --- | --- |
| 已有资产 | 五 agent + 状态机 + 门禁 + `wiki_search` 全部现成 | 只有 `@video/llm` + prompt 注册表 |
| 语料接入 | 已在用同一份 | 需复制 wst 语料进本仓库 |
| 重复度 | 无 | 重建五 agent + Canon 门禁 + LLM 循环 + 语料副本 |
| 运行时 | pi 扩展（本会话内可用） | Node CLI |
| 插画出口 | 需跨仓桥接（§8） | 原生（`video story` 在本仓库） |

**推荐 A1。置信度：高。** 依据：`extensions/wiki/db.ts` 的 `DEFAULT_WIKI_DB_PATH` 已指向 wst 快照，
`wiki_search` 五张表就是这五张；`tests/smoke.test.ts` 已证明章节级链路可跑。
A2 的唯一优势是插画出口近，但那条出口用**文件契约**接即可（§8），不需要把写作搬过去。

### 取舍 B：上游提示词放哪

| | Option B1：全部写进 `prompts/` | Option B2：wst 有的查表，没有的写 Markdown | Option B3：全查表 |
| --- | --- | --- | --- |
| 与 ADR-0013 §3 的一致性 | 违反（wst 改名即失效 / 内容重复） | **一致** | 一致但 wst 没有 bible/beats/choices 的键 |
| 离线可用性 | 好 | 查询失败需降级 | 差（语料不可达则无提示词） |
| 重复内容 | 26 条 wst 提示词被复制成第二份 | 无 | 无 |

**推荐 B2。置信度：高。** B2 保住 ADR-0013 §3 的「Markdown 单一来源」不变量，
同时让 snowflake 这类已有资产零成本复用。四个阶段各有本地 `prompts/stages/<stage>.md`，
outline 额外在运行时查 `system.snowflake_page`，`found: false` 时回落本地提示词并附警告。

### 取舍 C：上游产物算不算 canon

| | Option C1：上游产物走 Canon Change | Option C2：上游产物是 authored state，走独立门禁 |
| --- | --- | --- |
| 语义 | 上游设定也是「正典」 | 上游设定是**作者意图**，只有进入正文才成为 canon（ADR-0002 §Authored state） |
| 流程复杂度 | 每个阶段一次 propose→validate→approve | 每个阶段一次 Q8 编辑器门禁（`CONTEXT.md` 定义为 level 2 ask） |
| 与既有模型一致性 | 破坏（canon = 从已批准正文派生） | **一致** |

**推荐 C2。置信度：高。** ADR-0002 已把「authored state」与「canon」分开，
四个上游阶段的产物全部属于 authored state。**只有**当某个世界事实进入正文时，
才由 Continuity 通过 `canon_propose` 走 canon 流程。

---

## 7. 与章节级管线的衔接

```
/novel bible ─┐
/novel outline ─┤→ 前置门禁（必须已定稿）
/novel beats ─┘         │
                        ▼
              delegate_to_planner（Q22 template_refs 门禁继续生效）
                        │
              delegate_to_writer（上下文 + bible 摘要 + 本章拍表 + 滚动 recap）
                        │
              delegate_to_critic（pattern_ref 指向 writing_patterns）
                        │
              delegate_to_continuity（对照 world-truth.yaml 校验）
                        │
              canon_approve（编辑器门禁 = 人审章节）
```

**滚动 recap**：新增 `story/recap.md`，`delegate_to_writer` 在每章写完（`mergeProseIntoChapter`
之后）追加一条「本章发生了什么」的摘要，每条 ≤200 字，人可编辑；不设审批门禁。
作用：让第 N 章的上下文包含前 N–1 章的**摘要**而非全文——
这是长篇一致性的主要机制。**放 authored state，不放 canon**（它会过期，且不是世界事实）。

**上下文预算**：单次调用 = bible 摘要（≤500 字）+ outline 段落摘要（≤800 字）+
本章拍表（≤600 字）+ recap 末尾（≤800 字）+ 上一章结尾片段（≤600 字）+ 语料引用 top-5
（每条截断到 ≤600 字）。总上限约 6K 字。

---

## 8. 与 ai-video-factory 的接口（契约）

ai-video-factory 侧新增 `video novel-story <novel-repo> --chapters 1-3`，
读**已定稿章节**，产出 `projects/<film>/article.md`，之后走既有 `video story --plan/--apply` → `video make`。

**本设计只需保证下面三点**（对方据此实现）：

1. 章节文件路径：`<novelRepo>/chapters/NNNN.md`。
2. 章节 frontmatter 至少含 `status`（只有 `approved` / `canonized` 的章节可被消费）；
   `plan` 里有 `objective` / `conflict` / `beats`（既有 schema）。
3. 正文里的场景标记：`@scene id=<id> pov=<pov>`（既有 Q5 形状）——视频端按 `@scene` 切分镜头。

**章节 → 镜头的映射规则**（双方共用，避免两套理解）：

| 小说 | 视频 |
| --- | --- |
| 一个 `@scene` 段 | 一个 `scenes[]` 条目（`id` / `duration` / `narration` / `caption`） |
| 段落首句 | `caption` |
| 段落全文 | `narration` |
| 出场人物 | `story.roles.<key>`（人物形象走 `assets/characters/` 角色圣经） |

`duration` 由旁白字数按 ~220–240 字/分钟换算（ai-video-factory 的旁白密度基准）。

---

## 9. 实施步骤

每步带 `verify:`，严格串行（后一步消费前一步的产物）。**动代码前先写 ADR-0014**（§11）。

| # | 步骤 | verify |
| --- | --- | --- |
| 0 | 写 `docs/adr/0014-upstream-authoring-stages.md`，锁 §11 的 Q39–Q45 | ADR 文件存在；`docs/README.md` 索引 +1 行；`.planning/STATE.md` 记录新里程碑 |
| 1 | `lookup_wst_prompt` 工具 + `extensions/wiki/prompt.ts`（判别联合、`missing_key` / `db_unavailable`） | 取回 `system.snowflake_page`（zh）与 `language` 回落；未知键返回 `found: false`；DB 缺失返回 `db_unavailable` 且不抛错 |
| 2 | `/novel bible` + 命令接线（`extensions/index.ts` 显式子命令、`config/route.yaml` intent、en/zh 字符串、工具 `promptSnippet` / `promptGuidelines`）+ 本地 `prompts/stages/bible.md` | 三条产物含 `template_refs`；人物卡含 `arc.yaml`；`world-truth.yaml.draft` 门禁跑通；离线 fixture 跑绿 |
| 3 | `/novel outline` + `prompts/stages/outline.md` | 产出 `story/outline.md` + 更新 `story/story-lines.yaml`；段落摘要含人物弧线推进；lookup 失败时用本地提示词并附警告 |
| 4 | `/novel beats` + `prompts/stages/beats.md` + planner 门禁 | 启用上游的仓库里，拍表定稿前 `delegate_to_planner` 被拦；定稿后放行；未启用上游的仓库放行 |
| 5 | `/novel choices` + `prompts/stages/choices.md` | 套路与剧情各出 2–3 案；人删到剩一案；`chosen` / `template_ref` 落盘 |
| 6 | P2：孤儿提示词检测 `tests/prompt-registry.test.ts`（四个阶段提示词此时都已存在） | 在 `prompts/` 或 `prompts/stages/` 放一个没人用的 `.md` → 测试红；删掉 → 绿 |
| 7 | 滚动 `story/recap.md` | Writer 写完章节追加 recap（≤200 字）；人可编辑 |
| 8 | P3：两层评测（`evals/` + envelope + `scripts/prompt-eval.ts` + `npm run eval` / `eval:judge`） | 改提示词正文 → `npm run eval` 红；judge 缺轴 → 抛错不读成 pass；judge 与 generator 同 provider → 报错 |
| 9 | P6：新词条进 `CONTEXT.md`（按 ai-video-factory 条目格式，带 `_Avoid_`） | 每条新词条有 `_Avoid_` 行；`docs/README.md` 词条计数同步 |
| 10 | 真实 provider 冒烟：用 `examples/novel-scribe-demo/` 跑一遍上游四阶段 + 一章正文 | 产出可读；门禁拦下未过审的下游 |
| 11 | 文档：README 的命令表 + `AGENTS.md` 状态行 + `docs/README.md` | `docs/plans/index.md` 与 `docs/README.md` 与实际文件一致 |

**成本**：S（1、6、9）／M（2–5、7–8）／M（10–11）。

---

## 10. Vertical slice（最先做的那一刀）

**目标**：证明「上游阶段 + 语料 + 门禁」这条链真的通了。

**范围**（离线，mock LLM）：

1. 建一个最小 novel repo fixture：`world/`（空）、`story/premise.md`（一段话梗概）、
   `characters/sara/`。
2. `/novel bible --characters` → 选 1 条 `character_templates`（如「韩信」）
   → 产出 `characters/x/profile.yaml` + `characters/x/arc.yaml`。
3. **断言**：人物卡里的原型与弧线能追溯到具体语料 id（`template_refs` 非空且 id 能在
   `character_templates` 里查到）。
4. **断言**：门禁未过时 `/novel outline` 被拦，报错指出缺 bible 定稿文件。
5. `/novel outline` → `/novel beats` → `delegate_to_planner` 放行 → 断言 planner 拿到
   `template_refs`（Q22 门禁仍然生效）。

**证明四件事**：命令接线、文件契约、门禁真的拦、语料真的接上。

**不做**：不碰 Writer / Critic / Continuity；不接真实 provider；不写 wiki 之外的新语料通道。

---

## 11. 需要锁定的决策（→ ADR-0014）

| # | 决策 | 依据 |
| --- | --- | --- |
| Q39 | 四个上游阶段与 `lookup_wst_prompt` 工具在 pi-novel-scribe 实现；ai-video-factory 只做视频桥接，不复制语料、不重建写作管线 | §6 取舍 A |
| Q40 | 提示词来源混合策略：四个阶段各有本地 `prompts/stages/<stage>.md`；wst 已有的键（outline 的 `system.snowflake_page`）运行时查表（`lookup_wst_prompt`），查不到时回落本地阶段提示词并附警告；**不**把 26 条复制进 `prompts/` | §6 取舍 B；ADR-0013 §3 |
| Q41 | 上游阶段的门禁形态：复用 `openApprovalGate()` 原语，草稿后缀跟随产物（`.md.draft` / `.yaml.draft`）→ `$EDITOR` → 保存=批准；不另造审批流，不复用 `canon_approve` | P4；Q8 |
| Q42 | 上游产物属于 authored state，**不进** Canon Change 流程；进入正文的事实才走 `canon_propose` | §6 取舍 C；ADR-0002 |
| Q43 | 上游阶段的人审级别 = Q8 编辑器门禁，按 `CONTEXT.md` 为 level 2 ask；level 3（重大剧情变更显式批准）留给章节级。项目 `AGENTS.md` 把 `1 notify` 写成「open editor」，与本条冲突，另行统一 | §15；CONTEXT.md Q8；本设计的取舍 C |
| Q44 | 每个上游产物必须记录 `template_refs`（表 + id + 怎么用），沿用 Q22 的 `TemplateRef` 形状；Markdown 写 frontmatter，YAML 写顶层 | ADR-0008 / Q22 |
| Q45 | 滚动摘要是 authored state（`story/recap.md`），不是 canon；由 Writer 在每章写完后追加、人可编辑、不设审批门禁 | ADR-0002；§7 |

**另需登记（非决策，是缺口）**：

- `archetypes` 不在 DB 里，是 wst 仓库文件 `data/archetypes/<lang>/*.yaml`，且 `zh-CN` / `zh-TW`
  的 `core_traits` 仍是英文原文；本里程碑不接 archetype，后续里程碑再定目录配置与翻译。
- 语料里**没有**世界观条目与政体条目（`world_building` 类别在 wst 的 harvester 里存在但库中 0 行）——
  `scene_templates` 只能借场景，政体模板要新造（新造的数据是数据，不是代码）。
- `scene_templates.scene_synopses` 30/30 为空——取内容读 `scene_summaries`；`scene_templates`
  没有 category 列，物理 / 政治场景按标题与主题筛选。
- `character_templates.language_code`（48 `en` + 1 `zh`）与内容语言（中文）不一致，不能按该列过滤。
- `writing_patterns` 全部为 `zh`，且 `genre` / `tags` 在 `usage_rules` JSON 里；英文书无 pattern 来源。
- `prompts` 表含拼写键 `system.snowflake.expanded_sysnopsis`，部分键只有单语；
  `available_keys` 从 DB 读取，不硬编码。
- 项目 `AGENTS.md` 的 approval level 1 写成「open editor」，与 `CONTEXT.md` Q8 冲突（见 Q43）。

---

## 12. 风险

| 风险 | 缓解 |
| --- | --- |
| 上游阶段做过头，拖慢章节级管线 | Vertical slice 先证明链路；上游全部可选——没有 `story/beats/` 时章节级管线现状不变，只是少一层约束 |
| 语料被当权威，实际是参考 | 产物里的 `template_refs` 是**引用**不是**依据**；`provenance` 记来源；prompt 明写「模板是参考，不是指令」 |
| `writing_patterns` 338 条偏网文爽文，题材单一且只有 `zh` | 用 `usage_rules` 的 `genre` / `tags` 过滤；`/novel choices` 允许拒用全部候选；英文书跳过筛选并允许空结果 |
| 语料语言标注不可靠（`character_templates` 标 `en` 实为中文） | 不按 `language_code` 过滤；按内容与阶段语言选择；产物带 `template_refs` 可追溯 |
| 上游与 Continuity 重复校验 | `world-truth.yaml` 是唯一权威；`world/*.md` 只作文档；Continuity 只读前者 |
| 上游产物过期（人改了设定，章节还在旧设定上） | 已实现（v0.5 后续）：Planner 数据包含 `characterArcs`，计划记录 `character_states`；`findArcStageDivergences` 校验「章节 plan 的角色状态 vs arc.yaml 当前 stage」（跳过 approved/canonized），由 `delegate_to_continuity` investigate 模式报出 |
| 门禁流程太重，作者嫌烦 | 门禁默认打开编辑器（一次保存=批准），不做逐项打勾；门禁只在上游启用后生效，未过时命令报错并指出缺哪个文件 |
| 跨仓接口漂移（章节 frontmatter 改了，视频端没跟上） | §8 的三条契约写进两边文档；章节 schema 变更时两边同 PR |

---

## 附：本文引用的可核对位置

| 引用 | 位置 |
| --- | --- |
| 提示词孤儿检测 | `ai-video-factory/packages/cli/src/prompt-registry.test.ts` |
| 两层评测 | `ai-video-factory/packages/prompts/evals/`、`packages/cli/src/prompt-evals.ts` |
| 门禁 fail-closed + exit 2 | `ai-video-factory/packages/cli/src/production-gates.ts` |
| mock provider 是一等公民 | `ai-video-factory/config/llm.yaml`（`default: mock`） |
| 域语言条目格式 | `ai-video-factory/CONTEXT.md` |
| 计划文档格式 | `ai-video-factory/docs/plans/2026-12-20-novel-writing-design.md` |
| 本仓的 wiki 语料源 | `extensions/wiki/db.ts`（`DEFAULT_WIKI_DB_PATH`） |
| 本仓的门禁语义 | `extensions/editor/gate.ts`（Q8） |
| 本仓的既有 schema | `extensions/novel/schemas.ts`（`TemplateRef` / `StoryLine` / `Character`） |
| 本仓的场景标记形状 | Q5（`@scene id=… pov=…`） |
