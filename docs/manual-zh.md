# novel-scribe 中文安装使用手册

> 适用版本:v0.8.0(core + `novel` CLI + 薄适配层,ADR-0016)。
> 英文迁移指南见 [migration-v0.8.0.md](./migration-v0.8.0.md);设计决策见 [ADR 目录](./adr/)。

本手册按顺序走完:安装 → 建小说仓库 → 配模型 → 用 CLI 写完一章并通过质量门 → (可选)用 pi 扩展与 skills。

## 0. 三十秒理解产品

- **三个入口,同一内核**:所有业务逻辑在 `packages/core/`;入口只是壳。
  1. `novel` CLI(`bin/novel`)——跨 harness 的首选入口;
  2. pi 扩展(`extensions/index.ts`)——在 pi 会话里用 `/novel` 命令与工具;
  3. skills / agent 适配(`packages/adapters/skills/`、`packages/adapters/agents/`)——给其他 agent 工具用的薄入口,只调 CLI,不直接改文件。
- **小说仓库与代码仓库分离**(ADR-0001):你的小说是另一个目录,含 `chapters/`、`story/`、`characters/`、`state/` 等;本产品跨小说无状态。
- **作者是最终审批人**:AI 起草,保存($EDITOR 里)即批准,退出不保存即回滚;canon 变更走 `canon_propose` → 作者批准。
- **质量门**:新章节必须有通过的质量报告才能 `approved`;生产模型与质控模型必须不同,否则报 `QC_SAME_MODEL` 拒绝执行。

## 1. 环境要求

| 项 | 要求 |
|---|---|
| Node.js | ≥ 22(直接跑 TS 源码,`--experimental-strip-types`,无需构建)|
| 包管理 | npm(随 Node 提供)|
| pi | 仅 pi 扩展模式需要([pi](https://pi.dev/) v1.4.0 对等依赖)|
| 编辑器 | 建议 `VISUAL` 或 `EDITOR` 环境变量;未设置时用平台默认 |

## 2. 安装(源码安装)

```bash
# 1. 进入仓库
cd novel-scribe

# 2. 安装依赖
npm install

# 3. 验证安装(三条都应通过)
npm run check         # biome + tsc 类型检查
npm test              # vitest 全量回归(74 文件 / 668 测试,离线可跑)
./bin/novel --version # 打印 0.8.0
```

也可以不碰 `bin/`,用 npm script:`npm run novel -- --help`。

**可选:全局命令**。把 `bin/novel` 软链到 PATH 里,例如:

```bash
ln -s "$(pwd)/bin/novel" ~/.local/bin/novel
novel --help
```

(软链方式不需要全局安装包;`bin/novel` 内部按自身路径定位仓库。)

## 3. 建一个小说仓库

小说仓库是普通目录,建议单独 git 管理。

### 3.1 最快路径:复制示例

```bash
cp -R examples/novel-scribe-demo ~/my-novel
cd ~/my-novel
rm -rf state/runs        # 清掉示例运行产物,保留结构
```

### 3.2 手工建仓(最小结构)

```
my-novel/
├── chapters/            # 章节,文件名即章节号:0001.md、0002.md …
├── characters/<id>/profile.yaml
├── story/               # story-lines.yaml、timeline.yaml、foreshadowing.yaml、
│                        #   unresolved-threads.yaml、recap.md(随阶段生成)
└── state/               # project-status.yaml、quality/、runs/(工具自动生成)
```

章节 frontmatter 至少含 `status:`;其余字段(`plan:`、`review:` 等)由工具维护,详见 `packages/core/workflow/status.ts`。

### 3.3 让工具找到你的仓库

按以下顺序解析(无需全部配置):

1. **命令行 `--repo <路径>`** —— CLI 每个子命令都接受,优先级最高;
2. **`.pi/settings.json` 的 `novelRepo` 字段** —— 从当前目录向上逐级查找;
3. **`.pi/novel-state.yaml` 标记文件** —— 存在该文件的目录即仓库;
4. 都没有 → 回退为**当前目录**。

最省事的做法:在小说仓库根放一个空的 `.pi/novel-state.yaml`:

```bash
cd ~/my-novel && mkdir -p .pi && touch .pi/novel-state.yaml
```

### 3.4 初始化状态文件

```bash
novel status rebuild --repo ~/my-novel
```

`state/project-status.yaml` 是**读模型**:章节状态的权威来源始终是章节 frontmatter;rebuild 幂等,不会推翻已有的 `approved`/`canonized` 章节。

## 4. 配置模型(质量评估需要)

`config/models.yaml`(仓库自带,可被 `<小说仓库>/.novel/models.yaml` 覆盖)。**每个角色是有序候选链**:第 1 个是首选;某个候选调用失败(auth 错误、余额不足、网络错误、模型缺失等)自动切到下一个;全部失败才报 `MODEL_CHAIN_EXHAUSTED`:

```yaml
schema_version: 2
retry_wait_seconds: 10           # 候选失败后等多少秒再试下一个(0 = 立即)
roles:
  producer:                      # 写作/生产
    - provider: deepseek
      model: deepseek-v4-pro
    - provider: minimax          # 首选失败时回退
      model: MiniMax-M3.1-Flash
  qc:                            # 质控(与 producer 不同家族)
    - provider: zai
      model: glm-5.3-flash
    - provider: openai
      model: gpt-6-astra
  judge:                         # 评测裁判
    - provider: openai
      model: gpt-6-astra
    - provider: minimax
      model: MiniMax-M3.1-Flash
```

- **凭证由 pi 的模型运行时统一管理**(`packages/adapters/pi/model-runtime.ts` 走 pi 的 `ModelRuntime`):凡是在 `pi` CLI 里可用的 provider/model,CLI 里同样可用;本仓库不存放任何密钥。
- **回退是确定性的**(`packages/core/model-chain.ts`):任何尝试期抛错都切下一个候选;链条耗尽报 `MODEL_CHAIN_EXHAUSTED`(含完整链路与最后一个错误)。阶段命令按链选第一个在 registry 里存在的模型。
- **重试等待**:`retry_wait_seconds` 设定候选失败后等多久再试下一个(默认 0 立即;最后一个候选失败后不再等待,直接报错)。
- **QC 隔离不变**:producer 与 qc 的首选必须不同;qc 链会自动剔除与 producer 重叠的候选,所以任何回退组合都不会出现"生产=质控"同模型(`QC_SAME_MODEL`,失败关闭,不写报告、不调用模型)。
- 阶段/质量命令可用 `--config <路径>` 指定别的 models.yaml。

## 5. CLI 一步步写完一章

以下命令都可加 `--repo <路径>`;示例假设当前目录就是小说仓库。

### 5.1 看状态

```bash
novel status                 # 摘要:项目、活动卷、当前章节、当前运行
novel status --json          # 机器可读
novel status rebuild         # 重建状态文件
novel status --html          # 写静态快照 state/status.html
novel status --serve --port 4173   # 实时状态页(原生 HTML/JS,2 秒轮询)
```

### 5.2 上游创作阶段(按顺序)

每个阶段生成 `.md.draft` / `.yaml.draft` 草稿并**打开编辑器**:保存=批准晋升,不保存退出=回滚。

```bash
novel choices                # 题材与情节选择(tropes.yaml + plot.yaml)
novel bible                  # 世界观/政治/人物设定(可加 --world|--politics|--characters)
novel outline                # 结构大纲 + story-lines.yaml(可加 --structure <id> --premise "…")
novel beats --chapter 1      # 第 1 章节拍表(story/beats/chapter-0001.md;--chapters N 批量)
```

中文创作加 `--lang zh`(使用 `prompts/zh/` 的中文提示词):`novel bible --lang zh`。

### 5.3 写作循环

```bash
novel plan 0001              # 生成章节计划(可 --chapters 1-8 批量、--scope "…")
novel draft 0001             # 按计划起草正文
novel review 0001            # Critic 评审(可 --rubric "…")
novel continuity inspect     # 连续性检查(--mode inspect|investigate|refresh,--character <id>)
```

`novel write` 是一条龙:取下一个非终态章节,起草后在 `$VISUAL` → `$EDITOR` → 平台默认编辑器里打开,**保存即进入人工编辑完成**。

### 5.4 质量门与批准

```bash
novel quality 0001           # 生成 state/quality/chapter-0001.yaml
novel approve 0001           # 需要一份 verdict: pass 的报告才能批准
```

- LLM 只输出维度分 + 证据;**加权总分、阈值、门禁判定全部由代码计算**(不可被模型操纵)。
- 新章节没有通过的质量报告不能进入 `approved`;历史 `approved`/`canonized` 章节不被追溯推翻。

### 5.5 每步产物

每条命令都会在 `state/runs/<run-id>/` 写 `<step>.json` + `<step>.html`(模板在 `templates/steps/`,可用 `<小说仓库>/templates/steps/` 覆盖)。交互式运行会自动开浏览器;无头/CI 设 `NOVEL_NO_OPEN=1`。

## 6. pi 扩展模式(可选)

### 6.1 安装到 pi

```bash
# 方式 A:临时加载(仓库根执行)
pi -e ./extensions/index.ts

# 方式 B:作为 pi 包安装(项目本地,先建立信任)
pi install ./
```

### 6.2 配置

项目根 `.pi/settings.json`(指向小说仓库;`wikiDbPath` 可选——语料库快照默认在 `data/scribe-2026-08-07-authorconsole-restore.db`(`.gitignore` 排除,不入 git;新机器 clone 后需恢复该文件或设 `wikiDbPath` 指向别处);路径无效时自动降级为 `wikiReferences: null` + 警告,**不阻塞写作**):

```json
{
  "novelRepo": "../my-novel",
  "wikiDbPath": "/path/to/wiki.db"
}
```

### 6.3 在 pi 里用

```
/novel write                  # 写下一章(编辑器门)
/novel bible | outline | beats | choices
/novel approve 0001           # 质量门通过后批准
```

LLM 侧工具:`delegate_to_planner / delegate_to_writer / delegate_to_critic / delegate_to_continuity / delegate_to_quality`、`wiki_search`、`lookup_wst_prompt`、`canon_propose` / `canon_approve` 等。

**无头模式权限**:headless 下 pi 权限系统会拦工具调用,需在 `.pi/extensions/pi-permission-system/config.json` 里把上述工具设为 `"allow"`。

### 6.4 真实 LLM 冒烟(可选)

```bash
perl -e 'alarm 360; exec @ARGV' pi --provider MiniMax --model MiniMax-M3 \
  -e ./extensions/index.ts \
  -p "Call the delegate_to_writer tool now with chapter_id='0001.md' to draft the chapter."
```

约 30–90 秒;章节转 `human_editing`,并验证 wiki 降级路径。

## 7. 给其他 agent 工具装 skills(可选)

```bash
mkdir -p .agents/skills
cp -R packages/adapters/skills/novel \
      packages/adapters/skills/novel-stages \
      packages/adapters/skills/novel-quality .agents/skills/
```

agent 角色提示词在 `packages/adapters/agents/`,复制进对应目录即可。**skills/agents 只调用 `novel` CLI,绝不直接改小说仓库文件。**

## 8. 常见问题

| 症状 | 原因与处理 |
|---|---|
| `QC_SAME_MODEL` 报错 | `producer` 与 `qc` 首选相同,或 qc 链全部与 producer 重叠;改 `models.yaml` 让两者不同 |
| `MODEL_CHAIN_EXHAUSTED` 报错 | 某角色整条链都失败(auth/余额/网络);错误信息列出尝试顺序与最后一个原因,逐个排查 key 与额度 |
| 提示 wiki 不可用 | `data/` 下的语料库快照被移走且未设 `wikiDbPath`;属**降级不阻塞**,要换库就配 `.pi/settings.json` 的 `wikiDbPath` |
| 命令找不到小说仓库 | 用 `--repo`,或放 `.pi/novel-state.yaml` 标记,或配 `.pi/settings.json` 的 `novelRepo` |
| 打开了奇怪的开发者 | 设 `VISUAL` / `EDITOR` 环境变量,如 `export VISUAL=vim` |
| HTML 自动开浏览器碍事 | 设 `NOVEL_NO_OPEN=1` |
| `unknown option: …` | 跑 `novel --help` 核对;阶段专属选项(`--world`、`--tropes` 等)只对对应子命令有效 |

## 9. 命令速查

```text
novel status [--json|--html] | rebuild | --serve [--port n]
novel quality <ch> [--config <models.yaml>] [--lang en|zh]
novel approve <ch>
novel write [--lang en|zh]
novel plan <ch> [--chapters n] [--scope "…"]
novel draft <ch> [--input "…"]
novel review <ch> [--rubric "…"]
novel continuity <query> [--mode inspect|investigate|refresh] [--character id]
novel bible [--world|--politics|--characters] [--lang en|zh]
novel outline [--structure id] [--premise "…"]
novel beats [--chapter n | --chapters n]
novel choices [--tropes|--plot] [--genre a,b] [--tags x,y]
novel --version | --help
```

章节号 `<ch>` 用文件名去扩展名,如 `0001`。
