# novel-scribe

> **Novel writing product with a deterministic core, `novel` CLI, and thin harness adapters.**
> Status: **v0.1 through v0.5 and v0.8.0 complete** (15 implementation phases + v0.5 upstream authoring stages + v0.8.0 pstack product migration, **668/668 tests passing**). v0.5 ships `/novel bible`, `/novel outline`, `/novel beats`, `/novel choices`, `lookup_wst_prompt`, rolling recap, and two-layer prompt evals ([ADR-0014](docs/adr/0014-upstream-authoring-stages.md)); v0.8.0 adds the `novel` CLI, status/quality/HTML pipeline, and thin skill/agent adapters ([ADR-0016](docs/adr/0016-pstack-product-migration.md)).
> **v0.8.0:** pstack-style product migration complete ([design](docs/plans/2026-12-20-pstack-product-migration-design.md) · [ADR-0016](docs/adr/0016-pstack-product-migration.md) · [migration guide](docs/migration-v0.8.0.md)).

A TypeScript [pi](https://pi.dev/) extension that orchestrates five agents
(Director, Planner, Writer, Critic, Continuity) for novel writing. The
extension is stateless across novels; each novel lives in its own
git-managed peer repo (see [ADR-0001](docs/adr/0001-separate-novel-repo.md)).

## What's in this build

v0.1 ships the full vertical — substrate, agents, schemas, workflow engine, and UI adapter:

- **Substrate** — `extensions/index.ts`, `state/path-resolver.ts`, `workflow/status.ts`, `editor/open.ts` + `gate.ts`. No `any`, no inline imports, erasable TypeScript only.
- **Five agents** + a thin **Director** as a `config/route.yaml` router ([ADR-0004](docs/adr/0004-director-route-yaml-router.md)): `Planner` emits `plan:`, `Writer` emits `prose:`, `Critic` emits `review:`, `Continuity` derives reader/character knowledge and refreshes `state/character-beliefs.yaml`. All four invoke pi's `ModelRegistry.complete()` for LLM calls.
- **P0 schemas + Canon Change lifecycle** — `extensions/novel/schemas.ts` (Character, Character Knowledge, Scene, Story Line, Foreshadowing, Unresolved Thread, Timeline Event, Canon Change); `canon.ts` proposes/validates/applies/deprecates `.yaml.draft` files.
- **Workflow engine** — 13-edge transition graph, `requires_state` gate (block deterministic dispatch before the LLM tool loop), `canon_approve` tool wired to the editor gate, resume-on-exit scan on `session_start`.
- **Slash command** — `/novel write` opens the next chapter in `$VISUAL` → `$EDITOR` → platform default. Save = approve, no-save = rollback.
- **Phase 7 tmux UI** — `extensions/tmux/widget.ts` registers a custom widget that surfaces resumable chapters, active story lines, and pending canon drafts. Works in plain pi (no tmux required); tmux layout snippet is opt-in via `docs/phase-7/`.
- **Phase 8 LLM Wiki** — `extensions/wiki/` + `extensions/tools/wiki-search.ts` exposes a `wiki_search` tool that consults the wst NovelScribe reference corpus (story_lines / character_templates / scene_templates / writing_patterns / prompts). FTS5 BM25 + embedding candidates → top 5 picks with rationale; local ranking is the default, LLM rerank is opt-in via `rerank: true` ([ADR-0015](docs/adr/0015-local-first-wiki-ranking-and-caches.md)). `wikiDbPath` in `.pi/settings.json` overrides the snapshot default. Per [ADR-0006](docs/adr/0006-llm-wiki.md).
- **Phase 9 Multilingual (en + zh)** — `extensions/i18n/` + `prompts/zh/*.md` localize tool descriptions, prompt snippets, status display, and error messages; override chain = command flag > chapter frontmatter > settings > auto-detect > fallback; `/novel write --lang=zh`. Per [ADR-0007](docs/adr/0007-multilingual.md).
- **Phase 10 Wiki-first context** — every context packet (Writer / Planner / Critic) deterministically derives a wiki query and injects `wikiReferences` into the LLM prompt; session-scoped rerank cache + budget cap (no novel-repo writes); `Scene.template_refs` are mandatory on plans unless explicitly exempt (Q22, gated by `requires_state`); Critic issues gain an optional `pattern_ref` grounding them in `writing_patterns`. Degrades to `null + warning` when wiki is unavailable — never blocks writing. Per [ADR-0008](docs/adr/0008-wiki-first-context.md).
- **Phase 11 Multi-chapter planning** — `/novel plan --chapters=N` (1–8) batches N successive plan writes into one LLM call; per-block Q22 `template_refs` validation isolates failures (N-1 plans written, failed files untouched); wiki packet computed once for the batch. Per [ADR-0009](docs/adr/0009-multi-chapter-planning.md).
- **Phase 12 Sample novel + CI smoke** — `examples/novel-scribe-demo/` peer fixture (5 chapters, 2 characters, 2 story lines, 1 foreshadowing, 1 thread, 1 timeline event) plus offscreen vitest smoke (`tests/smoke.test.ts`) driving the full planner→writer→critic vertical with mocked ModelRegistry; deterministic, no model secrets, no flake. Per [ADR-0010](docs/adr/0010-sample-novel-and-ci-smoke.md).
- **Phase 13 Writer frontmatter safety** — `mergeProseIntoChapter` merges prose into the chapter's existing frontmatter instead of overwriting it; `chapter:` / `pov:` / `plan:` / `review:` survive every draft. Per [ADR-0012](docs/adr/0012-v0-3-writer-safety-and-embedding-eval.md) Q29.
- **Phase 14 Embedding retrieval evaluation** — wiki search merges BM25 (FTS5) and 32-dim embedding candidates before the LLM rerank; a fixed 15-query ground-truth eval measured vector precision@1 0.933 vs BM25+LLM 0.867 → merged. Per [ADR-0012](docs/adr/0012-v0-3-writer-safety-and-embedding-eval.md) Q30/Q31.
- **Phase 15 Prompt improvement** — all 10 agent system prompts (`prompts/*.md` + `prompts/zh/*.md`) rewritten to the wst structural template (Identity / Critical Constraints / Procedure / Output Schema / Anti-patterns), enforced by `tests/prompts.test.ts` structural invariants. Per [ADR-0013](docs/adr/0013-v0-4-prompt-improvement.md) Q33–Q38.
- **v0.5 Upstream authoring stages** — `lookup_wst_prompt` (bilingual wst `prompts` lookup with soft misses); `/novel bible` (world / politics / characters + gated `state/world-truth.yaml`); `/novel outline` (structure template + runtime `system.snowflake_page` + `story/story-lines.yaml`); `/novel beats` with the opt-in planner gate (`story/beats/chapter-NNNN.md`); `/novel choices` (tropes + plot choices); rolling `story/recap.md`; orphan-prompt registry test; two-layer prompt evals (`npm run eval`, `npm run eval:judge`). Per [ADR-0014](docs/adr/0014-upstream-authoring-stages.md) Q39–Q45.
- **v0.8.0 pstack product migration** — domain logic extracted to `packages/core` (no pi imports) with `packages/cli` (`bin/novel`) and thin pi / skills / agents adapters; per-repo `state/project-status.yaml` read model + `novel status --serve` live page; producer/QC model isolation with deterministic quality scoring and the `/novel approve` gate (`config/models.yaml`, `QC_SAME_MODEL` fail-closed); every step emits `StepResult` JSON + HTML under `state/runs/<run-id>/` from `templates/steps/`. Per [ADR-0016](docs/adr/0016-pstack-product-migration.md) Q48–Q54.

## Try it

```bash
# Install dev deps
npm install

# Quality gates
npm run check    # biome check + tsc --noEmit
npm test         # vitest (offline; mocks ModelRegistry)
npm run eval     # structural prompt eval against evals/ snapshots
npm run release:check  # version + CLI + docs + check + test + eval preflight

# Load the extension in pi from the workspace root
pi -e ./extensions/index.ts
```

In pi, type:

```
/novel bible                    # world / politics / characters (--world|--politics|--characters)
/novel outline                  # structure + story-lines.yaml
/novel beats --chapters 2       # chapter-NNNN.md beat sheets
/novel choices                  # tropes.yaml + plot.yaml
/novel write
/novel approve 0001             # requires a passing quality report
```

CLI (`bin/novel`): `status`, `status --serve`, `write`, `plan`, `draft`, `review`, `continuity`, `quality <chapter>`, `approve <chapter>`, `bible`, `outline`, `beats`, `choices` (agent/stage commands write `state/project-status.yaml` + `state/runs/<run>/<step>.{json,html}` and open the HTML report).
Skill adapter: `packages/adapters/skills/novel/SKILL.md`.

Each upstream stage drafts `.md.draft` / `.yaml.draft` artifacts and opens
them in `$VISUAL` / `$EDITOR`; saving approves and promotes, quitting without
saving rolls back. `/novel write` opens the next chapter file the same way.

## Layout

```
packages/
  core/                          deterministic domain logic — no pi imports (ADR-0016 Q48)
    agents/                      planner / writer / critic / continuity runners + reporting
    stages/                      bible / outline / beats / choices runners + corpus readers + planner-gate
    workflow/                    status enum + transitions + write/approve core
    novel/                       schemas, canon, context packets, recap, resume-scan
    wiki/                        schema, db, fts, vector, cache, search, inject, prompt
    orchestrator/ editor/ commands/ i18n/ state/
    quality*.ts                  producer/QC isolation + deterministic scoring + gate (Q50)
    status.ts status-server.ts   project-status.yaml read model + live status page (Q49/Q52)
    render.ts                    StepResult → JSON + HTML (Q51)
    adapters.ts fs.ts browser.ts RuntimeEnv / Model / Editor / Browser ports
  cli/novel.ts                   `novel` command dispatch
  adapters/
    pi/                          ModelRegistry bridge (model-runtime, stage-context, agent-deps)
    skills/                      novel / novel-stages / novel-quality SKILL.md entry points
    agents/                      agent-tool markdown entry points
extensions/                      pi adapter layer — registers tools/commands, forwards to core
  index.ts agents/ commands/ stages/ tools/ orchestrator/ wiki/ editor/ workflow/ i18n/ tmux/
bin/novel                        `novel` executable (Node 22+, strip-types)
config/
  route.yaml                     13 novel intents + meta route
  models.yaml                    producer / qc / judge model roles (Q50)
prompts/                         agent + stage prompts (en + zh)
templates/                       layout.html, steps/*.html (Q51), status/ (Q52)
scripts/                         prompt-eval.ts, release-check.ts
evals/                           cases, envelope snapshots, report.yaml
tests/                           74 vitest spec files (668 tests)
```

## Design docs

| Doc                                                                | Purpose                                                                                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CONTEXT.md](CONTEXT.md)                                           | Canonical glossary of 23 locked architectural terms                                                                                                              |
| [.planning/STATE.md](.planning/STATE.md)                           | Milestone + phase tracker (v0.1–v0.5 + v0.8.0 complete)                                                                                                          |
| [docs/plans/2026-12-20-upstream-authoring-stages-design.md](docs/plans/2026-12-20-upstream-authoring-stages-design.md) | v0.5 upstream stages + six conventions design (已实现)                                                                                                             |
| [docs/plans/2026-12-20-pstack-product-migration-design.md](docs/plans/2026-12-20-pstack-product-migration-design.md) | v0.8.0 pstack-style product migration design (已实现)                                                                                                              |
| [docs/migration-v0.8.0.md](docs/migration-v0.8.0.md)                | Moving from the pi-only workflow to CLI + adapters (v0.8.0)                                                                                                      |
| [docs/manual-zh.md](docs/manual-zh.md)                           | 中文安装使用手册(安装 + 全流程,v0.8.0)                                                                                                                            |
| [pi-novel-architecture-review.md](pi-novel-architecture-review.md) | Original spec (v0.4 with Update Log)                                                                                                                             |
| [AGENTS.md](AGENTS.md)                                             | Project guide for agent tools (conventions, rules)                                                                                                               |
| [docs/README.md](docs/README.md)                                   | Project-wide doc index                                                                                                                                           |
| [docs/adr/](docs/adr/)                                             | Architecture Decision Records (16 accepted; ADR-0008 amends ADR-0006 §6; ADR-0009 + 0010 cover v0.2; ADR-0012 covers v0.3 Q28–Q32; ADR-0013 covers v0.4 Q33–Q38; ADR-0014 covers v0.5 Q39–Q45; ADR-0015 covers Q46–Q47; ADR-0016 covers v0.8.0 Q48–Q54) |
| [docs/phase-7/README.md](docs/phase-7/README.md)                   | tmux UI stance + opt-in layout                                                                                                                                   |

## License

MIT
