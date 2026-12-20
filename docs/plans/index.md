# Plans

里程碑级设计文档。一条里程碑一份，文件名 `YYYY-MM-DD-<topic>-design.md`，
首行的 `**状态：**` 是索引与外部工具读取的唯一依据。

> 与 `docs/adr/` 的分工：**ADR 锁决定**（追加式，永不修改已签发的 ADR，用新 ADR 取代）；
> **本目录锁设计**（可被新设计取代，但取代时要留下指向）。
> 每个里程碑的设计文档在落地时，会产出一份 ADR 把关键决策编号锁定（Q39+ 续接）。

## 里程碑

| 里程碑 | 状态 | 设计文档 | 摘要 |
| --- | --- | --- | --- |
| v0.5 — Upstream authoring stages | 已实现 | [2026-12-20-upstream-authoring-stages-design.md](./2026-12-20-upstream-authoring-stages-design.md) | 上游创作阶段：`/novel bible`（世界观·政治·人物）、`/novel outline`、`/novel beats`、`/novel choices`，加上 `lookup_wst_prompt` 工具与滚动 recap；同时吸收 ai-video-factory 的六条工程约定（孤儿提示词检测、两层评测、门禁即文件、mock provider、域语言条目格式、计划目录）。 |
| v0.8.0 — pstack 式产品迁移 | 已实现 | [2026-12-20-pstack-product-migration-design.md](./2026-12-20-pstack-product-migration-design.md) | 从 pi 插件迁往 `core + novel CLI + 薄 adapter + skills`；新增项目/卷/章节状态文件、生产与质控模型隔离、每步 HTML 模板输出、简易实时状态页。 |

## 约定

- **状态行**：文件首行写 `**状态：** 已实现 | 设计待评审`。只有「已实现」才进实现排期。
- **结论先行**：第 0 节给结论与依据，不铺垫。
- **每步带 `verify:`**：实施步骤表里每一行都要有可观察的验证方式。
- **取舍带置信度**：方案对比必须写「推荐哪个 + 置信度 + 前提」。
- **边界显式**：写清楚不做什么、哪些仓库/模块/状态机不动。

## 索引维护

新增或替换设计文档时，同步更新本表；再由 `docs/README.md` 的文档索引指向本目录。
