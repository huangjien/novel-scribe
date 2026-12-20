# pstack 式产品迁移与 v0.8.0 开发设计（2026-12-20）

**状态：** 已实现（ADR-0016 已签发；core + `novel` CLI + 薄 pi/skills/agents adapter、状态文件、模型隔离、HTML 输出与实时状态页已落地）

**版本目标：** 0.8.0

**目标：** 保持现有章节与上游创作功能不变，把项目从 pi 插件收敛为
pstack 式产品：**确定性 core + `novel` CLI + 薄 harness adapter + 跨 harness skills/agents**。
v0.8.0 同时加入项目/卷/章节状态文件、生产与质控模型隔离、每步 HTML 结果模板，以及
无框架的实时状态页面。

---

## 0. 结论先行

- **产品形态**：`packages/core` 承载领域逻辑；`packages/cli` 提供 `novel` 命令；
  `extensions/` 只保留 pi adapter；skills/agents 只做“何时调用哪个命令”的薄入口。
- **不重建功能**：现有 `planner / writer / critic / continuity / canon` 与
  `bible / outline / beats / choices`、wiki 检索、editor gate、i18n、eval 全部保留。
- **状态文件**：每个 novel repo 增加 `state/project-status.yaml`，同时记录项目、卷、章节状态；
  章节 frontmatter 仍是章节状态源，状态文件是原子重建的读模型。
- **质量控制**：增加 `producer` 与 `qc` 两个模型角色。二者解析到同一 provider+model 时
  **fail closed**，不允许生产与质控共用模型。
- **HTML 输出**：每一步产生一个 JSON `StepResult` 和一个 HTML 结果，模板放在
  `templates/steps/<step>.html`；HTML 是额外产物，不替换现有 Markdown/YAML。
- **实时状态页**：`novel status --serve` 使用 Node 内置 `http` 和单页 HTML/JS 轮询
  `state/project-status.yaml`，不引入前端框架，首屏只显示当前项目/卷/章节/运行步骤/门禁。
- **兼容策略**：没有 `story/volumes.yaml` 的旧仓库默认单卷 `main`；没有质量报告的旧
  `approved` / `canonized` 章节在迁移时保持有效，新章节审批必须过质量门禁。

---

## 1. 边界

**负责**

- pstack 式目录与 adapter 边界迁移。
- 状态文件、卷定义、质量评分、HTML 模板、状态页、CLI 命令。
- 保持旧 pi `/novel` 命令可用，必要时通过薄 adapter 调用 core。
- 更新测试、文档、版本和迁移说明。

**不负责**

- 不改 wst 语料，不复制语料。
- 不把 canon 模型改为“由 AI 自动批准”；作者仍是最终权威。
- 不做完整 Web 应用、数据库或前端构建链；HTML 只做静态模板和原生 JS。
- 不重写既有 Agent 提示词或章节级语义，只增加角色/channel 和结果包装。

**跨仓约束**

- novel repo 仍是独立 Git 仓库；状态文件、报告和 HTML 写入 novel repo，不写入扩展源码目录。
- `packages/core` 不得 import pi API、harness 类型或具体 provider SDK；只依赖 Node 标准库、
  `js-yaml` 和 core 内部类型。

---

## 2. 目标架构（pstack 式产品）

```text
novel-scribe/
├── packages/
│   ├── core/                     # 纯确定性领域层，无 harness import
│   │   ├── domain/               # schemas, canon, continuity, status, volumes
│   │   ├── workflow/             # status machine, transitions, gates
│   │   ├── stages/               # bible/outline/beats/choices runners + corpus readers
│   │   ├── agents/               # planner/writer/critic/continuity orchestration
│   │   ├── wiki/                 # SQLite/FTS/vector/reference lookup
│   │   ├── quality/              # rubric, model-role guard, score/report
│   │   ├── render/               # StepResult → HTML templates
│   │   └── adapters/             # interfaces: ModelClient/Editor/Browser/Fs/Notify
│   ├── cli/                      # `novel` binary, status server, interactive commands
│   └── adapters/
│       ├── pi/                   # current extensions/index.ts moved/wrapped here
│       └── skills/               # pstack-style skills/agents/commands for other harnesses
├── templates/
│   ├── steps/                    # one HTML template per step
│   └── status/                   # status dashboard HTML+JS
├── prompts/                      # existing prompts (agent + stage), unchanged
├── evals/                        # existing prompt evals
└── tests/                        # core + CLI + adapter conformance tests
```

迁移期兼容：现有 `extensions/` 继续可加载；所有业务函数逐步改为从 `packages/core` re-export，
pi 入口只负责注册工具、解析 `ctx.model`、转发事件和打开浏览器。迁移完成后删除旧实现，
不保留两套业务逻辑。

### 2.1 Adapter 接口（最小集合）

```ts
interface ModelClient {
  complete(request: {
    role: "producer" | "qc";
    system: string;
    messages: Message[];
    signal?: AbortSignal;
  }): Promise<ModelResponse>;
}

interface EditorClient {
  open(filePath: string): Promise<{ saved: boolean; exitCode: number | null }>;
}

interface BrowserClient {
  open(filePathOrUrl: string): Promise<void>;
}

interface RuntimeEnv {
  cwd: string;
  now: () => Date;
  fs: FsAdapter;
  editor: EditorClient;
  browser: BrowserClient;
  notify(text: string): void;
}
```

`core` 只接收这些接口；pi adapter 提供 `ctx.modelRegistry.complete` / `$EDITOR` /
`open`；CLI adapter 提供 provider 配置、`$EDITOR` 和本地浏览器打开；测试注入 fake client。
缺少能力时由 core 明确拒绝（例如没有 editor 时不自动批准），不静默降级为模型自动决定。

---

## 3. 项目状态管理文件

### 3.1 文件与权威关系

新增：

```text
<novelRepo>/
├── story/
│   └── volumes.yaml              # 可选：卷定义（id / title / chapter_range）
└── state/
    ├── project-status.yaml       # 项目 + 卷 + 章节状态（机器维护的读模型）
    ├── quality/chapter-NNNN.yaml # 每章质量报告
    ├── runs/<run-id>/            # 每次运行的 StepResult JSON + HTML
    └── status.html               # 可选静态快照
```

权威关系：

1. **章节状态**仍以 `<novelRepo>/chapters/NNNN.md` frontmatter 的 `status` 为源（保留 Q9）。
2. **卷定义**以 `story/volumes.yaml` 为源；缺失时自动建立默认卷 `main`。
3. `state/project-status.yaml` 是**项目/卷/章节状态的统一读模型**：
   - `project.status`、`volumes[].status` 由 core 根据章节进度与显式运行状态维护；
   - `chapters[]` 从章节 frontmatter、质量报告和运行记录重建；
   - 任何一步开始/结束/失败/等待作者确认都更新该文件。
4. 状态文件由 core 写入，skill/模型不能直接编辑。每次写入用“临时文件 + rename”原子替换，
   并先获取项目级文件锁；同一 `run_id` 重跑必须收敛到相同结果（幂等）。

### 3.2 Schema（v1）

```yaml
schema_version: 1
project:
  id: demo-novel
  title: 示例小说
  status: drafting            # planning | drafting | reviewing | completed | paused
  active_volume: main
  current_chapter: "0002"
  updated_at: 2026-12-20T10:00:00Z
  counts:
    planned: 1
    drafted: 2
    approved: 0
volumes:
  main:
    title: 第一卷
    status: drafting          # planned | drafting | reviewing | completed | paused
    chapter_range: ["0001", "0012"]
    current_chapter: "0002"
    counts:
      planned: 1
      drafted: 2
      approved: 0
chapters:
  "0001":
    volume: main
    file: chapters/0001.md
    status: approved
    word_count: 3200
    quality:
      score: 86
      verdict: pass
      report: state/quality/chapter-0001.yaml
    updated_at: 2026-12-20T09:40:00Z
  "0002":
    volume: main
    file: chapters/0002.md
    status: drafting
    word_count: 1200
    quality: null
    updated_at: 2026-12-20T10:00:00Z
current_run:
  id: run-20261220-1000
  step: write
  status: running              # running | waiting_for_author | done | failed
  adapter: pi
  started_at: 2026-12-20T10:00:00Z
  finished_at: null
  error: null
```

### 3.3 状态规则

- 卷状态默认由章节聚合：无章节 `planned`；有未定稿章节 `drafting`；全部进入审阅 `reviewing`；
  全部 `approved`/`canonized` 且无 pending `completed`。
- 作者/运行显式 `paused` 保留到下一次显式 resume；项目 `paused` 优先于卷推导结果。
- 旧仓库没有 `project-status.yaml`：`novel status rebuild` 从现有章节 frontmatter 生成，
  默认卷 `main`，`current_chapter` 取最小非终态章节或最后一章。
- 状态变化必须先过既有工作流转移检查；新增状态仅扩展 schema 时同步迁移脚本和测试。

---

## 4. 质量控制与评分（生产与质控模型隔离）

### 4.1 模型角色配置

新增全局/项目配置（不写密钥）：

```yaml
# config/models.yaml（仓库默认，可被 <novelRepo>/.novel/models.yaml 覆盖）
schema_version: 1
roles:
  producer:
    provider: deepseek
    model: deepseek-v4-pro
  qc:
    provider: openai
    model: gpt-4.1-mini
  judge:
    provider: mock-alt
    model: mock-alt
```

- provider 认证只走环境变量/密钥配置，不写入仓库。
- `ModelRouter.resolve(role)` 返回 `{provider, model}`。
- **硬约束**：`producer` 与 `qc` 解析结果 `(provider, model)` 不能相同。相同即抛
  `QC_SAME_MODEL`，不自动换模型、不降级、不生成质量报告，并写入
  `state/project-status.yaml` 的 `current_run.status: failed`。
- 生产调用（planner/writer/上游阶段/director）只能拿 `producer`；Critic、质量评分和
  审阅调用只能拿 `qc`。现有 `delegate_to_critic` 在 pi adapter 中必须请求 QC 模型；
  若当前会话没有可用的 QC 模型，报错并提示配置另一个模型。

### 4.2 质量报告与门禁

新增 `extensions` 迁移后的 `quality` 核心阶段，CLI 命令：`novel quality <chapter>`。

```yaml
# state/quality/chapter-0001.yaml
schema_version: 1
chapter: "0001"
rubric_version: 1
producer_model: { provider: deepseek, model: deepseek-v4-pro }
qc_model: { provider: openai, model: gpt-4.1-mini }
prompt_hash: sha256:...
axes:
  plot: 82
  character: 78
  prose: 85
  pacing: 74
  continuity: 90
weights:
  plot: 0.25
  character: 0.25
  prose: 0.25
  pacing: 0.15
  continuity: 0.10
score: 81.7
verdict: pass                 # pass | revise | reject | blocked
issues: []
evidence: []
created_at: 2026-12-20T10:05:00Z
```

- LLM 只产出轴分数和证据；**加权总分、阈值、门禁由确定性代码计算**。
- 默认规则（可配置）：每轴 0–100；总分 ≥ 80 且无轴 < 60 → `pass`；
  60–79 或单轴 < 60 → `revise`；< 60 → `reject`。
- 质量门禁接在章节 `reviewing`/`approved` 之前：新章节进入 `approved` 必须有
  `verdict: pass` 的质量报告；`blocked`/失败不能自动通过。
- 确定性检查（字数、schema、`template_refs`、continuity divergence）先于模型评分；
  确定性失败直接 `blocked`，不浪费 QC 调用。
- 迁移兼容：旧仓库已有 `approved` / `canonized` 章节不追溯否定；`novel quality --all`
  可显式补跑历史章节。

---

## 5. 每步 HTML 输出与模板

### 5.1 StepResult 统一产物

core 把每个步骤结果统一成：

```ts
interface StepResult {
  schema_version: 1;
  run_id: string;
  step: string;                 // bible | outline | beats | choices | plan | draft | review | continuity | quality | status
  project: string;
  status: "ok" | "failed" | "waiting_for_author";
  summary: string;
  inputs: Record<string, unknown>;
  artifacts: Array<{ path: string; kind: "markdown" | "yaml" | "json" }>;
  sections: Array<{ heading: string; body: string }>;
  quality?: unknown;
  warnings: string[];
  next_actions: string[];
}
```

每次执行同时写出：

- `state/runs/<run-id>/<step>.json`（机器可读、稳定契约）
- `state/runs/<run-id>/<step>.html`（给人看的结果）
- 原有 Markdown/YAML 产物不变

运行环境交互式时，写入后调用 `BrowserClient.open(file://...)` **同时弹出 HTML**；
`--no-open` 或 CI/headless 环境只写文件并输出路径。弹出失败只报 warning，不影响主命令结果。

### 5.2 模板结构

```text
templates/
├── layout.html                 # 公共 shell（inline CSS、meta、页眉页脚）
├── steps/
│   ├── bible.html
│   ├── outline.html
│   ├── beats.html
│   ├── choices.html
│   ├── plan.html
│   ├── draft.html
│   ├── review.html
│   ├── continuity.html
│   ├── quality.html
│   ├── status.html
│   └── error.html
└── status/
    ├── index.html
    └── status.js
```

- `renderStepHtml(step, result)` 读取内置模板；项目可在
  `<novelRepo>/templates/steps/<step>.html` 覆盖。
- 采用极简占位符渲染（`{{slot}}` 替换 + 显式列表片段），不引入前端框架或构建链；
  所有模型/作者文本先 HTML escape，禁止直接插入原始 HTML。
- 每个模板至少展示：标题、当前 run/状态、输入摘要、产物路径、关键数据表、错误/警告、
  下一步命令。
- 模板缺失时使用 `layout.html` 的通用回退，并在结果中记录 `template_missing` warning。

---

## 6. 简易实时状态页

命令：`novel status --serve [--port 4173]`。

- 使用 Node 内置 `node:http`，无第三方依赖、无构建步骤。
- 路由：
  - `GET /` → `templates/status/index.html`
  - `GET /status.js` → `templates/status/status.js`
  - `GET /api/status` → 读取 `state/project-status.yaml` 并返回 JSON（按 mtime 缓存）
- `status.js` 每 2 秒 `fetch("/api/status")` 并更新 DOM；文件缺失时显示“尚未初始化”，
  不抛错。
- **首屏优先显示**：项目状态、当前卷、当前章节、当前运行步骤/状态、最近更新时间、
  待处理门禁、最近错误。下方再显示卷表和章节表；可简陋，不做图表/框架。
- 额外输出模式：`novel status --json`（原始 JSON）、`novel status --html`（写
  `state/status.html` 静态快照，内嵌状态 JSON，无需服务器也能打开）。
- 状态文件由原子 rename 更新；服务器每次请求重新读取，避免读到半文件。

---

## 7. 迁移计划（按可验证单元）

| # | 阶段 | 产出 | verify |
| --- | --- | --- | --- |
| 0 | 版本与设计锁定 | `package.json` / lock 版本 0.8.0；本设计；ADR-0016（Q48–Q54） | 版本字段一致；`npm run check` 通过 |
| 1 | core 抽离 | `packages/core` 承接现有领域逻辑；adapter 接口定义；`extensions/` 变薄包装 | 现有 622 测试全绿；core 无 pi import |
| 2 | 状态文件 v1 | `project-status.yaml` schema、原子写入、`story/volumes.yaml`、`novel status rebuild/read` | fixture 重建幂等；旧仓库默认 `main` 卷；状态与 frontmatter 一致 |
| 3 | 质量模型隔离 | `config/models.yaml`、`ModelRouter`、`QC_SAME_MODEL` fail-closed、`quality` 报告与门禁 | 同模型配置报错；不同模型生成报告；未过 QC 不能进入 approved |
| 4 | HTML 模板与弹出 | `StepResult`、`templates/steps/*`、renderer、BrowserClient | 每步生成 JSON+HTML；模板齐全；HTML escape 测试；`--no-open` 生效 |
| 5 | 实时状态页 | `novel status --serve`、`status/index.html`、`status.js`、`--html` | 启动临时端口，API 返回状态；Web 页面轮询更新；无框架依赖 |
| 6 | pstack adapter + CLI 命令 | `novel` 命令表、skills/agents 薄入口、pi adapter 兼容层 | CLI 与 pi adapter 对同一 fixture 输出一致；skill 无直接文件写入指令 |
| 7 | 文档与发布 | README/AGENTS/CONTEXT/STATE/迁移指南；移除旧重复实现 | 文档索引一致；全套 check + test + eval 绿 |

阶段 1–2 是基础；3–5 可并行推进（接口在阶段 1 固定）；6 在 CLI 与 adapter 稳定后做。

---

## 8. 方案取舍

| 选择 | 结论 | 理由 |
| --- | --- | --- |
| 继续 pi 插件 | 否 | 锁定 pi API，分发上限低；现有业务逻辑仍可复用，但应降级为 adapter |
| 纯 skills/agents | 否 | 无确定性门禁、schema 校验、测试；模型会跳过或改坏状态文件 |
| pstack 式 core + CLI + skills | **是** | 保留现有资产、可跨 harness、确定性逻辑仍在代码中；代价是迁移和产品维护成本 |
| 状态文件做唯一章节状态源 | 否 | 破坏现有 Q9 章节 frontmatter 与 622 测试；改为状态读模型 + frontmatter 之源 |
| 生产/质控同模型 | 否 | 自己评自己；规格明确要求隔离，必须 fail closed |
| 引入前端框架 | 否 | 状态页只需轮询和静态展示；Node 内置 http + 原生 JS 足够 |

**推荐置信度：中高。** 前提：需要有非 pi harness 的用户和跨 harness 分发目标；若只做个人 pi 工作流，继续插件更省成本。

---

## 9. Vertical slice（第一刀）

目标：一次证明“状态文件 + 模型隔离 + HTML 模板 + 状态页”全部接通，且不改章节创意流程。

1. 用最小 novel repo fixture（`chapters/0001.md`、`story/volumes.yaml`、空 `world/`）。
2. 执行 `novel status rebuild`：生成 `state/project-status.yaml`，断言项目/卷/章节状态正确。
3. 执行 `novel quality 0001`：注入 fake `producer` 与不同 `qc` 模型，生成
   `state/quality/chapter-0001.yaml` 与 `state/runs/<id>/quality.html`。
4. 断言同模型配置返回 `QC_SAME_MODEL` 且不写最终报告。
5. 启动 `novel status --serve`，请求 `/api/status` 并断言返回最新状态与当前 run。
6. 断言 HTML 模板生成成功且所有模型文本被 escape；`--no-open` 不启动浏览器。

---

## 10. 需要锁定的决策（→ ADR-0016）

| # | 决策 | 依据 |
| --- | --- | --- |
| Q48 | 产品形态 = `packages/core`（无 harness import）+ `novel` CLI + 薄 pi/skills adapter；纯 skills/agents 不作为引擎 | §2；避免行为漂移 |
| Q49 | 每个项目使用 `state/project-status.yaml`；章节 frontmatter 仍是章节状态源；`story/volumes.yaml` 可选，缺省卷 `main`；状态文件原子重建且由 core 维护 | 保留 Q9 + 新需求 |
| Q50 | 生产与质控使用独立模型角色；同一 `(provider, model)` 时 fail closed；质量评分与门禁由 core 和确定性代码计算 | 用户要求；防止自评 |
| Q51 | 每个步骤输出 JSON `StepResult` + HTML；HTML 模板在 `templates/steps/`，项目可覆盖；交互式弹出浏览器，headless 可关闭 | 新需求；保持旧产物 |
| Q52 | 实时状态页由 `novel status --serve` 提供，Node 内置 http + 原生 HTML/JS 轮询 `/api/status`，不引入框架；支持 `--html` 静态快照 | 新需求；低依赖 |
| Q53 | 旧仓库兼容：无状态文件可重建，无卷配置默认 `main`，既有 approved/canonized 不追溯；pi 入口保留为 adapter | 不破坏现有功能与测试 |
| Q54 | v0.8.0 作为迁移里程碑版本；实现顺序按 §7，先 core/status，再 quality/HTML/status page，再 skills/CLI 收口 | 用户指定版本 |

---

## 11. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 抽 core 时破坏 pi 插件行为 | 先加 adapter 壳、保留旧测试作 golden contract；每阶段跑 622 测试 |
| pi 会话无法提供与 producer 不同的 QC 模型 | ModelRouter fail closed，提示配置 `qc` 角色；不允许静默复用当前模型 |
| 状态文件与 frontmatter 不一致 | status 文件只做读模型；每次重建/写入前从磁盘聚合；提供 `status rebuild` 修复 |
| 多进程同时写状态文件 | 项目级 lock + 临时文件 + rename；`run_id` 幂等重试 |
| HTML 注入/模型内容危险 | 全部文本 escape、无远程资源、模板不接受模型原始 HTML；模板测试覆盖 |
| 浏览器弹出影响自动化/CI | 默认交互式弹出；`--no-open`、`NOVEL_NO_OPEN=1`；失败降级为 warning |
| 状态页启动阻塞 CLI | serve 是显式命令；只在显式 `--serve` 监听；默认一次性 `status` 输出后退出 |
| 迁移做成大重写 | 严格按 §7 小步验证；每步保留旧入口；不做双份业务逻辑 |

---

## 12. 文档索引

- 设计：本文
- ADR：`docs/adr/0016-pstack-product-migration.md`（待设计评审后签发）
- 迁移说明：`docs/migration-pstack.md`（阶段 7 产出）
- 现有资产：`docs/plans/2026-12-20-upstream-authoring-stages-design.md`、`docs/adr/0014-*`、`docs/adr/0015-*`
