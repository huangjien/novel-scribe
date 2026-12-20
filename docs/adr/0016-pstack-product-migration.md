# ADR-0016: v0.8.0 — pstack 式产品迁移（core + CLI + 状态文件 + 质控隔离 + HTML）

**Status:** Accepted
**Date:** 2026-12-20
**Authors:** pi-novel-scribe (v0.8.0 planning)
**Decisions:** Q48（core+CLI+薄 adapter），Q49（项目/卷/章节状态文件），Q50（生产/质控模型隔离），Q51（每步 HTML 模板），Q52（简易实时状态页），Q53（旧仓库兼容），Q54（v0.8.0 迁移顺序）

**Design:** [docs/plans/2026-12-20-pstack-product-migration-design.md](../plans/2026-12-20-pstack-product-migration-design.md)

## Context

v0.5 completed at 622 tests. The novel domain logic lives in `extensions/` but is coupled to pi's extension API. The product needs:

- cross-harness distribution (pi, CLI, skills/agents);
- project/volume/chapter status in a durable file;
- producer/QC model separation with deterministic scoring;
- per-step HTML results with templates;
- a simple live status page without a frontend framework.

The existing novel repo file contract, editor gate, workflow statuses, wiki, prompts, and tests must stay compatible.

## Decision

### 1. Product shape (Q48)

Target architecture is `packages/core` (no harness imports) + `packages/cli` (`novel` command) + thin adapters under `packages/adapters/` (pi and skills). The current pi entry remains available as an adapter during migration. Skills/agents are thin entry points and must not edit novel repo files directly.

### 2. Project status file (Q49)

Each novel repo has `state/project-status.yaml` with project, volumes, chapters, and current run. Chapter frontmatter remains the source of chapter status (Q9); the status file is an atomically rebuilt read model maintained by core. `story/volumes.yaml` is optional; a missing file means one default volume `main`. Writes use a lock + temp file + rename. `novel status rebuild` repairs/reconstructs the file.

### 3. Quality control and model isolation (Q50)

Model roles (`producer`, `qc`, `judge`) are configured in `config/models.yaml` (override: `<novelRepo>/.novel/models.yaml`), without secrets. Producer and QC resolving to the same `(provider, model)` throws `QC_SAME_MODEL` and fails closed. LLM output is limited to axis scores + evidence; weighted totals, thresholds, and gate decisions are computed in code. Quality reports live at `state/quality/chapter-NNNN.yaml`. New chapters cannot enter `approved` without a passing report; legacy approved/canonized chapters are not retroactively invalidated.

### 4. Per-step HTML output (Q51)

Core defines a stable `StepResult` JSON contract. Every step writes `state/runs/<run-id>/<step>.json` and `.html`; existing Markdown/YAML artifacts remain unchanged. Templates live in `templates/steps/` (project override: `<novelRepo>/templates/steps/`). Rendering escapes all model/author text. Interactive runs open the HTML in the browser; `--no-open` / `NOVEL_NO_OPEN=1` disables it for headless/CI.

### 5. Live status page (Q52)

`novel status --serve` uses Node built-in `node:http` and native HTML/JS. It serves `/`, `/status.js`, and `/api/status`; the API reads `state/project-status.yaml` per request. The script polls every 2 seconds and shows the first screen (project, active volume, current chapter, current run, updated time, adapter). `novel status --html` writes a static snapshot. No frontend framework or build step.

### 6. Compatibility (Q53)

- Missing status file: rebuild from existing chapter frontmatter.
- Missing `story/volumes.yaml`: default volume `main`.
- Existing pi `/novel` commands stay usable through the pi adapter.
- Existing `approved` / `canonized` chapters remain valid; explicit `novel quality --all` can backfill.

### 7. Version and sequence (Q54)

`0.8.0` is the migration milestone version. Implementation follows design §7: core extraction → status file → quality → HTML → status page → CLI/skills adapter → docs. The first vertical slice covers status rebuild + quality report with fake producer/QC + HTML render + status API.

## Consequences

- `packages/core` becomes the single source of business logic; `extensions/` shrinks to adapters.
- Status file updates become part of every command, requiring atomic writes and migration tests.
- Model configuration gains roles; pi adapter must surface a clear failure if the session cannot provide a distinct QC model.
- HTML templates add a small product surface without a framework dependency.
- New state and report files live in the novel repo and are Git-friendly.

## Alternatives considered

- **Stay pi plugin**: lowest short-term cost, high harness lock-in and low distribution ceiling.
- **Pure skills/agents**: easy distribution, but deterministic gates/validation/tests would be lost.
- **Status file as chapter-status authority**: breaks Q9 frontmatter and existing tests; rejected in favor of read model + frontmatter source.
- **Frontend framework for status page**: unnecessary for polling/table display; rejected.
