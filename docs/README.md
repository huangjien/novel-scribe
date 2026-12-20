# novel-scribe — docs index

Project documentation. Read top-to-bottom on first contact; jump to a
specific doc only when you know what you're looking for.

## Top-level

| Doc                                                                   | Audience                                   | Read when                                             |
| --------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------- |
| [README.md](../README.md)                                             | humans (project landing)                   | You want a 60-second tour.                            |
| [AGENTS.md](../AGENTS.md)                                             | agent tools (Copilot / Claude / Pi itself) | You need conventions, commands, status table.         |
| [CONTEXT.md](../CONTEXT.md)                                           | all                                        | You want the canonical glossary of 23 locked terms.   |
| [pi-novel-architecture-review.md](../pi-novel-architecture-review.md) | design reviewers                           | You want the original spec (v0.4) and the Update Log. |
| [.planning/STATE.md](../.planning/STATE.md)                           | maintainers                                | You want milestone + phase + ADR tracking.            |
| [migration-v0.8.0.md](./migration-v0.8.0.md)                          | users / maintainers                        | You are moving from the pi-only workflow to CLI + adapters. |
| [manual-zh.md](./manual-zh.md)                                        | users (Chinese)                            | 中文安装使用手册:安装、建仓、配置、逐步写作全流程。                   |

## Architecture Decision Records

ADR directory: [`adr/`](./adr/)

| ADR                                                         | Decision                                                                                              | Locks                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------- |
| [0001](./adr/0001-separate-novel-repo.md)                   | Separate novel repo                                                                                   | Q1                                |
| [0002](./adr/0002-prose-as-source-canon-derived.md)         | Prose-as-source, canon-as-derived                                                                     | Q2                                |
| [0003](./adr/0003-substrate-first-mvp.md)                   | Substrate-first MVP                                                                                   | Q10                               |
| [0004](./adr/0004-director-route-yaml-router.md)            | Director as `route.yaml` router with LLM fallback                                                     | Q13 + Q16                         |
| [0005](./adr/0005-subagents-earned-not-declared.md)         | Subagents earned, not declared                                                                        | Q11                               |
| [0006](./adr/0006-llm-wiki.md)                              | LLM Wiki — cross-project SQLite reference corpus                                                      | Q17 + Q18                         |
| [0007](./adr/0007-multilingual.md)                          | Multilingual support (en + zh)                                                                        | Q19 + Q20                         |
| [0008](./adr/0008-wiki-first-context.md)                    | Wiki-first context — corpus as mandatory prompt context                                               | Q21 + Q22 + Q23                   |
| [0009](./adr/0009-multi-chapter-planning.md)                | Multi-chapter planning — plan-only scope, one LLM call → N plan blocks                                | Q24 + Q25                         |
| [0010](./adr/0010-sample-novel-and-ci-smoke.md)             | Sample novel + CI smoke — representative shape, offscreen vitest runner                               | Q26 + Q27                         |
| [0011](./adr/0011-multi-chapter-tool-param.md)              | Multi-chapter `chapters` lives on the tool, not the route — clarifies ADR-0009 §Implementation impact | — (no new Q)                      |
| [0012](./adr/0012-v0-3-writer-safety-and-embedding-eval.md) | v0.3 — writer frontmatter safety + embedding retrieval evaluation                                     | Q28 + Q29 + Q30 + Q31 + Q32       |
| [0013](./adr/0013-v0-4-prompt-improvement.md)               | v0.4 — prompt improvement (Markdown-only; SQLite deferred to v0.5+)                                   | Q33 + Q34 + Q35 + Q36 + Q37 + Q38 |
| [0014](./adr/0014-upstream-authoring-stages.md)             | v0.5 — upstream authoring stages (bible / outline / beats / choices) + `lookup_wst_prompt`            | Q39 + Q40 + Q41 + Q42 + Q43 + Q44 + Q45 |
| [0015](./adr/0015-local-first-wiki-ranking-and-caches.md)   | Local-first wiki ranking (LLM rerank opt-in), in-process wiki/continuity caches                        | Q46 + Q47                         |
| [0016](./adr/0016-pstack-product-migration.md)              | v0.8.0 — pstack-style product migration (core + CLI + status file + QC isolation + HTML)               | Q48–Q54                           |

Sixteen issued, zero open. Every locked Q-decision traces to an ADR; ADR-0011 is the only clarification-only ADR (no new Q).

## Milestone plans

Design docs live in [`plans/`](./plans/). One per milestone, `YYYY-MM-DD-<topic>-design.md`,
with a `**状态：**` line at the top. The ADR locks the decisions a plan makes; the plan
holds the design itself. Index: [`plans/index.md`](./plans/index.md).

| Plan                                                     | Status         | Covers                                                                                     |
| -------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| [2026-12-20-upstream-authoring-stages-design.md](./plans/2026-12-20-upstream-authoring-stages-design.md) | 已实现 | Upstream authoring stages — `/novel bible` / `outline` / `beats` / `choices`, `lookup_wst_prompt`, rolling recap, plus six conventions adopted from ai-video-factory. |
| [2026-12-20-pstack-product-migration-design.md](./plans/2026-12-20-pstack-product-migration-design.md) | 已实现 | v0.8.0 pstack-style product migration — core + CLI + adapters, project/volume/chapter status file, producer/QC model isolation, step HTML templates, live status page. |

## Per-phase

| Phase             | Doc                                      |
| ----------------- | ---------------------------------------- |
| Phase 7 — tmux UI | [phase-7/README.md](./phase-7/README.md) |

(Phase 7 is the only phase with its own doc — it's the one with user-facing
opt-in configuration. The other phases ship in `extensions/` and `tests/`
with their conventions captured in `AGENTS.md`.)

## How this doc set fits together

```mermaid
flowchart TD
    R["README.md<br/>humans: 60-second tour"] --> A["AGENTS.md<br/>agent tools + humans: conventions, commands, status"]
    R --> C["CONTEXT.md<br/>all: 23 locked terms (glossary)"]
    R --> AR["pi-novel-architecture-review.md<br/>design reviewers: v0.4 + Update Log"]
    R --> S[".planning/STATE.md<br/>maintainers: phase + ADR tracking"]
    R --> D[docs/]
    D --> DR["README.md (this file)<br/>project-wide doc index"]
    D --> AD["adr/<br/>16 accepted, zero open (Q1–Q54; ADR-0011 is clarification-only)"]
    D --> PL["plans/<br/>milestone design docs + index"]
    D --> P["phase-7/<br/>Phase 7 tmux stance + opt-in layout"]
```

Update `STATE.md` first when milestones change, then mirror the change into
`AGENTS.md` and `README.md`. ADRs are append-only — never edit an issued
ADR; supersede it with a new ADR.
