# STATE.md — pi-novel-scribe

> **Project state tracker.** Single source of truth for what's locked in,
> what's open, and what comes next. Lives at `.planning/STATE.md` (GSD
> convention).

## Milestone: v0.1+ — Design lock + substrate + agents + schemas + workflow + tmux + wiki + i18n + wiki-first context

**Status:** complete
**Started:** 2026-09-13
**Closed:** 2026-09-20
**Tests:** 270/270 passing

### Implementation phases — all shipped

- [x] Phase 0 — Design review complete (`pi-novel-architecture-review.md` v0.4; Q1–Q16 locked)
- [x] Phase 0.5 — Substrate scaffold: `package.json`, `tsconfig.json`, `biome.json`, `extensions/index.ts`, status state machine, editor primitive, path resolver, 30 tests
- [x] Phase 1 — External editor (`extensions/editor/open.ts` + `gate.ts`; mtime-based decideOutcome)
- [x] Phase 2 — Agent registry + Director as route.yaml router (5 agents + Director; `config/route.yaml` with 9 intents; matchRoute with phrase > keyword priority), +14 tests
- [x] Phase 3 — Writer end-to-end (`composeSceneContext` + LLM `complete()`; writes `prose:` to chapter frontmatter), +13 tests
- [x] Phase 3.5 — Planner end-to-end (`extractYamlBlock` + LLM; writes `plan:` block), +15 tests
- [x] Phase 3.6 — Critic end-to-end (`composeCriticContext` + 5-field issue validation; writes `review:` block), +10 tests
- [x] Phase 4 — Continuity (read-side: parseScenesFromBody, deriveReaderKnowledgeAt, deriveCharacterKnowledgeAt, findDivergences; refresh mode writes `state/character-beliefs.yaml`), +16 tests
- [x] Phase 5 — Novel State (P0 schemas + Canon Change propose/validate/apply/deprecate lifecycle), +12 tests
- [x] Phase 6 — Workflow engine (12-edge transition graph, gate integration, `requires_state` checks, `canon_approve` tool, resume-on-exit scan), +29 tests
- [x] Phase 7 — tmux UI sketch (optional tmux layout + `extensions/tmux/widget.ts` custom widget — works in plain pi without tmux), +7 tests
- [x] Phase 8 — LLM Wiki (`extensions/wiki/` + `extensions/tools/wiki-search.ts`; SQLite consumer of wst NovelScribe reference corpus; FTS5 BM25 + LLM rerank top 5; per ADR-0006; `wikiDbPath` in `.pi/settings.json`), +21 tests
- [x] Phase 9 — Multilingual (en + zh) (`extensions/i18n/` module + `prompts/zh/*.md`; localized tool descriptions / prompts / status display; per ADR-0007; override chain = command flag > chapter frontmatter > settings > auto-detect > fallback; `/novel write --lang=zh`), +27 tests
- [x] Phase 10 — Wiki-first context (per ADR-0008): `extensions/wiki/{cache,context}.ts` add deterministic packet-level injection (Q21) + session-scoped rerank cache + budget (Q23) + Q22 `template_refs` gate; `Scene.template_refs`/`template_refs_exempt` + Critic issue `pattern_ref`; agent prompts consume wikiReferences as the default rhythm; `requires_state` gate enforces Q22; degrades to `null + warning` on wiki failure (never blocks writing)

---

## Milestone: v0.2 — Multi-chapter planning + sample novel + CI smoke

**Status:** complete
**Started:** 2026-09-20
**Closed:** 2026-09-20
**Tests:** 280/280 passing (was 270 pre-v0.2; +10 from multi-plan + smoke tests)

### Implementation phases — all shipped

- [x] Phase 11 — Multi-chapter planning (per ADR-0009): `delegate_to_planner` accepts `chapters=N` (1–8, clamped) for batch planning; single `ctx.modelRegistry.complete()` call returns N plan blocks; per-block Q22 validation isolates failures (N-1 plans written, failed files untouched); `composeBatchPlanRequest` shares novel-wide state once across the batch; wiki packet injected once for the batch. +7 tests in `tests/multi-plan.test.ts`.
- [x] Phase 12 — Sample novel + CI smoke (per ADR-0010): `examples/novel-scribe-demo/` peer fixture (5 chapters, 2 characters, 2 story lines, 1 foreshadowing, 1 thread, 1 timeline event); offscreen vitest smoke in `tests/smoke.test.ts` drives planner→writer→critic with mocked ModelRegistry and asserts file state + frontmatter + wiki degradation path. +3 tests. **Latent v0.1+ fix included:** `extensions/workflow/status.ts` `parseSimpleYaml` and `serializeFrontmatter` rewrote with js-yaml so the writer's `applyStatus` post-write transition no longer mangles the planner's object-valued `plan:` block.
- [x] **Tidy pass (post-v0.2):** ADR-0011 written to clarify that the Q24/Q25 `chapters` parameter lives on the `delegate_to_planner` TypeBox schema, not on the route's `params:` block (supersedes the misleading `config/route.yaml` row in ADR-0009 §Implementation impact). STATE.md "Resolved terms" + Q24/Q25 rows updated to point at ADR-0011. `docs/README.md` ADR index bumped to 11 entries; ADR-0009 + ADR-0010 dropped their stale "Proposed" tags (Accepted during Phase 11/12 but never reflected in the index).

### Locked decisions (architectural)

| #   | Decision                                                                                                                                                                                                                                  | Source                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | Separate novel repo, configured path (`novelRepo` config or `.pi/novel-state.yaml` marker)                                                                                                                                                | Q1 / ADR-0001                          |
| 2   | Prose-as-source, canon-as-derived. Approved prose is append-only.                                                                                                                                                                         | Q2 / ADR-0002                          |
| 3   | POV-derived character knowledge + authored `character-beliefs.yaml` overrides + authored `world-truth.yaml`                                                                                                                               | Q3                                     |
| 4   | Named N-lines per novel; `kind: bright \| dark \| subplot \| red-herring`                                                                                                                                                                 | Q4                                     |
| 5   | Inline scene markers in chapter prose, markdown-safe (`@scene id=...`)                                                                                                                                                                    | Q5                                     |
| 6   | Character profile = `characters/<id>/profile.yaml` (authored) + `state/character-beliefs.yaml` (derived)                                                                                                                                  | Q6                                     |
| 7   | Scene context packet composed deterministically by extension, no LLM                                                                                                                                                                      | Q7                                     |
| 8   | Approval gates open authored artifact in `$VISUAL`/`$EDITOR`; save = approve/edit, no-change = approve-as-stated, no-save = rollback                                                                                                      | Q8                                     |
| 9   | Workflow `status` lives in chapter frontmatter; `session_start` scans for non-terminal states to offer resume                                                                                                                             | Q9                                     |
| 10  | MVP scope: substrate-only first (extension + editor + status), agents later                                                                                                                                                               | Q10 / ADR-0003                         |
| 11  | Subagents earned by measured need, not declared up front (single Critic LLM w/ `category` field; reviewed before splitting out subagents)                                                                                                 | Q11 / ADR-0005                         |
| 12  | Scene schema: authored fields (Plan-time intent) vs derived fields (extension extracts after drafting)                                                                                                                                    | Q12                                    |
| 13  | Workflows are prompt-driven (LLM orchestrates agents dynamically)                                                                                                                                                                         | Q13 / ADR-0004                         |
| 14  | Recursion safety: hybrid — caps in Director prompt + runtime guards at tool-call boundary                                                                                                                                                 | Q14                                    |
| 15  | Skills = multi-file `SKILL.md` (frontmatter + body), on-demand loading, optional `scripts/` + `references/`                                                                                                                               | Q15                                    |
| 16  | Director = `config/route.yaml`-based router (modeled on `~/.agents/route.yaml`) with LLM fallback for ambiguous input (refines Q13)                                                                                                       | Q16 / ADR-0004                         |
| 17  | Wiki DB path: `wikiDbPath` setting → wst snapshot default; never `sync.db`                                                                                                                                                                | Q17 / ADR-0006                         |
| 18  | Wiki retrieval: FTS5 BM25 candidates + single LLM rerank call (content judgment, not control flow)                                                                                                                                        | Q18 / ADR-0006                         |
| 19  | Multilingual en/zh; override chain = command flag > chapter frontmatter > settings > auto-detect > fallback                                                                                                                               | Q19 / ADR-0007                         |
| 20  | Localized surface: tool descriptions, prompt snippets, status display, error messages                                                                                                                                                     | Q20 / ADR-0007                         |
| 21  | Wiki references composed into context packets by the extension (packet-level injection; agents cannot skip)                                                                                                                               | Q21 / ADR-0008                         |
| 22  | Plans must cite `template_refs`; exemption requires explicit `template_refs_exempt: true` + rationale                                                                                                                                     | Q22 / ADR-0008                         |
| 23  | Wiki rerank cache is session-scoped in-process only; novel repo never written for cache                                                                                                                                                   | Q23 / ADR-0008                         |
| 24  | Multi-chapter scope: `/novel plan --chapters=N` batches plans only; drafting stays single-chapter (author-as-final-authority preserved)                                                                                                   | Q24 / ADR-0009 _(placement: ADR-0011)_ |
| 25  | Planner batching semantics: one `ctx.modelRegistry.complete()` call returns N plan blocks; extension parses + validates per-block independently                                                                                           | Q25 / ADR-0009 _(placement: ADR-0011)_ |
| 26  | Sample novel shape: representative — 5 chapters, 2 characters, 2 story lines, 1 foreshadowing, 1 thread, 1 timeline event, no `wikiDbPath` (intentional degradation)                                                                      | Q26 / ADR-0010                         |
| 27  | CI smoke runner: offscreen vitest with mocked ModelRegistry; no real LLM, no secrets, no flake                                                                                                                                            | Q27 / ADR-0010                         |
| 28  | v0.3 scope: writer frontmatter safety (smoke-surfaced bug) + embedding retrieval evaluation (gated spike)                                                                                                                                 | Q28 / ADR-0012                         |
| 29  | Writer fix = YAML-aware frontmatter merge (`mergeProseIntoChapter`: read frontmatter, keep intact, append LLM prose below `\n---`; no body-merge)                                                                                         | Q29 / ADR-0012                         |
| 30  | Embedding eval = synthesized SQLite fixture: extend `tests/_helpers/wikiFixture.ts` with populated `embedding TEXT` column; `tests/embedding-eval.test.ts` compares BM25+LLM vs cosine-vector rerank on a fixed 10–20 query set per table | Q30 / ADR-0012                         |
| 31  | Embedding decision threshold = tie: vector-rerank merges only when precision is not worse than BM25+LLM on the synthetic fixture; below-tie = documented "not adopted; reason = <finding>"                                                | Q31 / ADR-0012                         |
| 32  | v0.3 phase structure = two phases (Phase 13 = writer safety; Phase 14 = embedding eval + conditional merge); so (i) ships regardless of (ii) verdict                                                                                      | Q32 / ADR-0012                         |
| 33  | v0.4 scope = α Markdown rewrite only: read wst `prompts` table once during Phase 15 design; do not expose wst rows at runtime this milestone                                                                                              | Q33 / ADR-0013                         |
| 34  | v0.4 coverage = 10 files: all 5 agents × {en, zh} rewritten in Phase 15; loader entry point (`loadAgentPrompt(name, lang)`) unchanged                                                                                                     | Q34 / ADR-0013                         |
| 35  | v0.4 naming = Markdown stays single source of truth: no runtime wst enumeration, no `extensions/i18n/wstPrompts.ts` module this milestone                                                                                                 | Q35 / ADR-0013                         |
| 36  | v0.4 per-agent scope = all 5 agents rewritten (writer / planner / critic / continuity / director, each in en + zh)                                                                                                                        | Q36 / ADR-0013                         |
| 37  | v0.4 phase structure = single Phase 15 (the original three-phase plan collapses because Q-A eliminates (β-1) + (β-2); only (α) remains)                                                                                                   | Q37 / ADR-0013                         |
| 38  | v0.4 SQLite deferred to v0.5+: `prompts` table ingestion, `lookup_wst_prompt` tool, soft-fallback semantics, and `system.<domain>.<verb>` naming are all out of v0.4 scope                                                                | Q38 / ADR-0013                         |

### ADRs

- [x] ADR-0001: Separate novel repo (Q1)
- [x] ADR-0002: Prose-as-source, canon-as-derived (Q2)
- [x] ADR-0003: Substrate-first MVP (Q10)
- [x] ADR-0004: Director as route.yaml router with LLM fallback (Q13 + Q16)
- [x] ADR-0005: Subagents earned, not declared (Q11)
- [x] ADR-0006: LLM Wiki — cross-project SQLite reference corpus (Q17 + Q18)
- [x] ADR-0007: Multilingual support (Q19 + Q20)
- [x] ADR-0008: Wiki-first context — corpus as mandatory prompt context (Q21 + Q22 + Q23)
- [x] ADR-0009: Multi-chapter planning — scope = plan-only, batching = one LLM call → N plan blocks (Q24 + Q25)
- [x] ADR-0010: Sample novel + CI smoke — representative shape, offscreen vitest runner (Q26 + Q27)
- [x] ADR-0011: Multi-chapter `chapters` lives on the tool, not the route — clarifies ADR-0009 §Implementation impact (no new Q)
- [x] ADR-0012: v0.3 — writer frontmatter safety + embedding retrieval evaluation (Q28–Q32)
- [x] ADR-0013: v0.4 — prompt improvement (Markdown-only; SQLite deferred) (Q33–Q38)

### Implementation phases (per review §27, refined by Q10, Q11, Q13, Q15) — all shipped

- [x] Phase 0 — Design review complete (`pi-novel-architecture-review.md` v0.4; Q1–Q16 locked)
- [x] Phase 0.5 — Substrate scaffold: `package.json`, `tsconfig.json`, `biome.json`, `extensions/index.ts`, status state machine, editor primitive, path resolver, 30 tests
- [x] Phase 1 — External editor (`extensions/editor/open.ts` + `gate.ts`; mtime-based decideOutcome)
- [x] Phase 2 — Agent registry + Director as route.yaml router (5 agents + Director; `config/route.yaml` with 9 intents; matchRoute with phrase > keyword priority), +14 tests
- [x] Phase 3 — Writer end-to-end (`composeSceneContext` + LLM `complete()`; writes `prose:` to chapter frontmatter), +13 tests
- [x] Phase 3.5 — Planner end-to-end (`extractYamlBlock` + LLM; writes `plan:` block), +15 tests
- [x] Phase 3.6 — Critic end-to-end (`composeCriticContext` + 5-field issue validation; writes `review:` block), +10 tests
- [x] Phase 4 — Continuity (read-side: parseScenesFromBody, deriveReaderKnowledgeAt, deriveCharacterKnowledgeAt, findDivergences; refresh mode writes `state/character-beliefs.yaml`), +16 tests
- [x] Phase 5 — Novel State (P0 schemas + Canon Change propose/validate/apply/deprecate lifecycle), +12 tests
- [x] Phase 6 — Workflow engine (12-edge transition graph, gate integration, `requires_state` checks, `canon_approve` tool, resume-on-exit scan), +29 tests
- [x] Phase 7 — tmux UI sketch (optional tmux layout + `extensions/tmux/widget.ts` custom widget — works in plain pi without tmux), +7 tests
- [x] Phase 8 — LLM Wiki (`extensions/wiki/` + `extensions/tools/wiki-search.ts`; SQLite consumer of wst NovelScribe reference corpus; FTS5 BM25 + LLM rerank top 5; per ADR-0006; `wikiDbPath` in `.pi/settings.json`), +21 tests
- [x] Phase 9 — Multilingual (en + zh) (`extensions/i18n/` module + `prompts/zh/*.md`; localized tool descriptions / prompts / status display; per ADR-0007; override chain = command flag > chapter frontmatter > settings > auto-detect > fallback; `/novel write --lang=zh`), +27 tests

### Resolved terms (formerly open)

The following were listed as "open" pre-implementation and are now resolved:

- **Scene schema field names + types** — locked in `extensions/novel/schemas.ts` (Q12)
- **Story line schema fields** — `objective / state / next_target / hidden_information / planned_reveal` shipped in `extensions/novel/schemas.ts`
- **Approval-level config location** — `config/route.yaml` per novel repo, overridable
- **Multi-chapter workflows** — shipped in v0.2 Phase 11 (Q24 = plan-only, Q25 = one LLM call → N blocks, ADR-0009); `/novel plan --chapters=N` batches plans with per-block failure isolation; see ADR-0011 for the tool-parameter vs. route-config clarification (supersedes §Implementation impact in ADR-0009)
- **Director's actual prompt template** — wired in `extensions/orchestrator/director.ts`; `prompts/director.md` no longer a placeholder
- **Critic quality eval harness** — `tests/critic-context.test.ts` (10 tests) + `tests/planner.test.ts` (7 tests) cover the schema-validation contract. Subagent split gated on measured need per ADR-0005.
- **Architecture review doc** — Update Log added; v0.4 reflects Q1–Q16 lock state.

### Files (current layout — shipped through Phase 10)

```
pi-novel-scribe/
├── package.json                # pi manifest under "pi" key + scripts (vitest 5, biome 2.5, TS 7)
├── tsconfig.json               # strict, Node strip-only (erasable TS)
├── biome.json                  # format + lint
├── vitest.config.ts            # v8 coverage provider
├── README.md                   # project overview (v0.1+)
├── AGENTS.md                   # agent guide (v0.1+ complete)
├── CONTEXT.md                  # 16 locked terms
├── pi-novel-architecture-review.md  # spec v0.4 + Update Log
├── .planning/STATE.md          # this file (v0.1+ complete; v0.2 scoped)
├── docs/
│   ├── README.md               # doc index
│   └── adr/                    # 8 ADRs (0001–0008 issued; 0009 + 0010 Proposed for v0.2)
├── extensions/
│   ├── index.ts                # ExtensionAPI default export; registers Director + 5 agents + status widget + wiki_search tool
│   ├── commands/novel-write.ts # /novel write handler
│   ├── agents/                 # director, planner, writer, critic, continuity (LLM-driven via ctx.modelRegistry.complete)
│   ├── orchestrator/           # director.ts + route.ts
│   ├── novel/                  # schemas, canon, canon-approval, continuity, continuity-refresh,
│   │                           #   context, plan-context, critic-context, resume-scan,
│   │                           #   requires-state, yaml-extract
│   ├── editor/                 # open.ts, gate.ts
│   ├── i18n/                   # strings/{en,zh}.ts, index.ts, language.ts, resolve.ts
│   ├── state/path-resolver.ts  # novelRepo resolution
│   ├── workflow/               # status.ts, transitions.ts
│   ├── tmux/widget.ts          # Phase 7 status widget
│   ├── wiki/                   # ADR-0006: schema.ts, db.ts (node:sqlite), fts.ts, rerank.ts, index.ts
│   │                           # ADR-0008: cache.ts (session-scoped in-memory cache + budget),
│   │                           #          context.ts (deterministic query derivation + packet injection)
│   └── tools/wiki-search.ts    # pi tool wrapper for the wiki
├── config/route.yaml           # 9 intents (write, plan, review, revise, continue, inspect, investigate, approve, reject)
├── prompts/                    # agent prompt templates (Markdown, en + zh)
├── examples/novel-scribe-demo/  # v0.2 peer fixture (5 chapters + 2 chars + 2 story lines + thread/foreshadow/timeline)
└── tests/                      # 30 vitest spec files (280 tests); _helpers/ has fakePi.ts, fakeChild.ts, wikiFixture.ts
```

---

## Milestone: v0.3 — Harden & extend

**Status:** complete (Phase 13 + Phase 14 shipped)
**Started:** 2026-09-20
**Closed:** 2026-09-20
**Tests (at start):** 280/280 passing
**Tests (after Phase 13):** 281/281 passing
**Tests (after Phase 14):** 282/282 passing (+1 embedding-eval test)

### Implementation phases — all shipped

- [x] **Phase 13 — Writer frontmatter safety** (per ADR-0012 Q29): shipped 2026-09-20. New `mergeProseIntoChapter(chapterPath, prose, fsAdapter?)` helper in `extensions/workflow/status.ts` reuses the existing js-yaml `parseFrontmatter`/`serializeFrontmatter` to preserve existing YAML frontmatter and append LLM prose below `\n---`. Fallback: file missing / empty / no frontmatter → synthesize default `{ status: "human_editing" }`. `extensions/agents/writer.ts` now calls `mergeProseIntoChapter` instead of `writeFileSync` (the latter was wiping frontmatter). New `tests/tool-writer.test.ts` case seeds a chapter with `chapter:`/`pov:`/`plan:`/`review:` frontmatter (simulating v0.2 end-state) and asserts all four keys survive the writer call. +1 test (281 total).
- [x] **Phase 14 — Embedding retrieval evaluation + merge** (per ADR-0012 Q30/Q31): shipped 2026-09-20. Extended `tests/_helpers/wikiFixture.ts` with `seedEmbeddingEvalFixture()` populating the `embedding TEXT` column on 15 rows across 3 tables with deterministic 32-dim bag-of-hashes TF vectors (a vectorizer that mirrors `extensions/wiki/vector.ts::textToVector`). New `extensions/wiki/vector.ts` (`vectorSearch` / `vectorSearchAll` + `textToVector` + `cosine`) — exports `snippetColumnFor`/`summaryColumnFor`/`languageColumnFor` from `extensions/wiki/fts.ts` to keep the per-table column map single-sourced. New `tests/embedding-eval.test.ts` runs both paths over a 15-query fixed ground truth. **Eval result:** BM25+LLM precision@1 = 0.867 (13/15); vector precision@1 = 0.933 (14/15) → **Q31 verdict: tie-or-better → MERGED.** `extensions/wiki/index.ts` now calls `ftsSearchAll` + `vectorSearchAll`, dedupes the union by `(table, id)` (FTS5 first), and sends the merged candidate set to the LLM rerank. `extensions/wiki/vector.ts` stays exported for ad-hoc use. +1 test (282 total).

---

## Open questions to revisit

---

## Milestone: v0.4 — Prompt improvement (Markdown-only)

**Status:** complete
**Started:** 2026-09-20
**Closed:** 2026-09-22
**Tests (at start):** 282/282 passing
**Tests (at end):** 283/283 passing (282 + 1 structural-invariants test on all 10 prompt files; coverage 84.18% stmts / 87.32% lines). Post-milestone hardening (same change): +24 tests covering canon-approval.ts, tmux/widget.ts (collectWidgetState + registerStatusWidget), i18n/strings/zh.ts, i18n/prompts.ts loader contract → 307/307; those four files now at 100/100/100/91% stmts. Second hardening pass: +50 tests for novel/requires-state.ts, novel/schemas.ts, novel/continuity.ts, agents/continuity.ts → 357/357; those files at 93.75/100/97.75/95.55% stmts; total coverage 91.24% stmts. Post-v0.4 maintenance: package version 0.0.1 → 0.4.0 (matches milestone); local type doubles aligned to published latest — @earendil-works/pi-ai + pi-coding-agent 0.85.1 → 1.4.0, typebox 1.3.30 → 1.4.3 (peer ranges stay `"*"`); 357/357 green on the new pins, zero API breaks. Same session: parseScenesFromBody regex tightened to same-line attribute gaps (an id-only marker no longer absorbs a later marker's pov; red-green +2 tests) and +28 tests across agents/{planner,critic,writer}.ts, orchestrator/{director,route}.ts error/edge branches → 390/390; orchestrator/director.ts branches 50% → 100%, agents/writer.ts → 100% stmts; total coverage 92.54% stmts / 83.42% branches.

### Implementation phases — all shipped

- [x] **Phase 15 — Prompt improvement** (per ADR-0013 Q33–Q38):
  1. Read the 26 rows in wst `prompts` table (single design-time read, `scribe-2026-08-07-authorconsole-restore.db`) — confirmed template: identity → critical constraints → core objective → procedure → output schema → anti-patterns; zh rows ~⅓ en length by leaning on structure.
  2. Canonical section set locked for all 10 files: Identity / Core Objective / Input Contract / Critical Constraints / Procedure / Output Schema / Anti-patterns / Failure conditions (en) · 身份 / 核心目标 / 输入契约 / 硬约束 / 流程 / 输出模式 / 反模式 / 失败条件 (zh). "Examples" omitted to bound token cost (wst rows run to 3705 chars).
  3. `prompts/writer.md` (en + zh) — already in wst shape from the pre-ADR session; normalized: added `## Identity` / `## 身份`, renamed Goal → Core Objective / 目标 → 核心目标, unified frontmatter `status:` line.
  4. `prompts/planner.md` (en + zh) — rewritten; now documents batch output shape `chapters: [{plan}, ...]` (ADR-0009, previously missing), Q22 citation gate, 8-scene budget, provisional tagging.
  5. `prompts/critic.md` (en + zh) — rewritten; now states the 5-field contract with the extension's silent-drop behavior (extractIssues requires all five strings), closed enums, verbatim-evidence rule, pattern_ref grounding.
  6. `prompts/continuity.md` (en + zh) — rewritten; three modes (inspect/investigate/refresh), draft-file-only writes, character-knowledge ≠ world-truth rule, unknown-over-invented stance.
  7. `prompts/director.md` (en + zh) — rewritten; route-table-first, announce-before-dispatch, one-question ambiguity rule, recursion caps, runtime-throw surfacing (Phase 2 matcher).
  8. `tests/prompts.test.ts` **new** — single structural-invariants test over all 10 files: frontmatter agent header, loader round-trip (`loadAgentPrompt` returns file bytes), 4 required sections per language, length bounds [800, 12000] chars. +1 test.
  9. `npm run check` (biome + tsc) exit 0; `npx vitest run` 283/283 green.
- [x] **(β-1) Wiki injection of `prompts` table** — **deferred to v0.5+** per ADR-0013 §6.
- [x] **(β-2) `lookup_wst_prompt(prompt_key, language)` tool** — **deferred to v0.5+** per ADR-0013 §6.

---

## Open questions to revisit

1. **Editor roundtrip testing without a real TTY** — still deferred (v0.3 explicitly excluded per ADR-0012 §1). Current unit-test injection suffices.
2. **Subagent split for Critic (Q11 / ADR-0005)** — still deferred. Re-evaluate when a Critic-quality metric exists; the v0.2 real-pi smoke produced one high-quality review (subjective) but no formal metric.
3. **Continuity reading more domain files** (`foreshadowing.yaml` / `unresolved-threads.yaml` / `timeline.yaml`) — still deferred (v0.3 explicitly excluded per ADR-0012 §1). The sample includes those files for forward-compat but no caller asks for them yet.
4. **CI integration of the real-pi smoke against `examples/novel-scribe-demo/`** — deferred (v0.3 explicitly excluded). Unit smoke runs in CI; promoting the real-pi smoke adds model-secrets + CI cost + flake. The smoke workflow is documented in `AGENTS.md` under "Real-pi smoke against the sample novel" for ad-hoc use.

---

## Milestone: v0.5 — Upstream authoring stages（已实现）

**Status:** complete（ADR-0014 accepted；Q39–Q45）
**Started:** 2026-12-20
**Closed:** 2026-12-20
**Tests (at start):** 390/390 passing (34 files)
**Tests (at end):** 622/622 passing (58 files)
**Design doc:** [docs/plans/2026-12-20-upstream-authoring-stages-design.md](../docs/plans/2026-12-20-upstream-authoring-stages-design.md)
**ADR:** [docs/adr/0014-upstream-authoring-stages.md](../docs/adr/0014-upstream-authoring-stages.md)（Q39–Q45）

### Implementation steps (design §9) — complete

- [x] **Step 0 — ADR-0014**：锁 Q39–Q45；`docs/README.md` 索引 +1 行；本文件记录里程碑。
- [x] Step 1 — `lookup_wst_prompt` 工具 + `extensions/wiki/prompt.ts`（判别联合、`missing_key` / `db_unavailable`）
- [x] Step 2 — `/novel bible` + 命令接线 + `prompts/stages/bible.md`（含 `world-truth.yaml.draft` 门禁）
- [x] Step 3 — `/novel outline` + `prompts/stages/outline.md`
- [x] Step 4 — `/novel beats` + `prompts/stages/beats.md` + planner 门禁
- [x] Step 5 — `/novel choices` + `prompts/stages/choices.md`
- [x] Step 6 — P2 孤儿提示词检测 `tests/prompt-registry.test.ts`
- [x] Step 7 — 滚动 `story/recap.md`（Writer 追加 ≤200 字/章，上下文读尾部 ≤800 字）
- [x] Step 8 — P3 两层评测（`scripts/prompt-eval.ts` + `evals/` + `npm run eval` / `eval:judge`）
- [x] Step 9 — P6 新词条进 `CONTEXT.md`（7 条新词条，23 个 Decision）
- [x] Step 10 — 真实 provider 冒烟：deepseek 通过 tools 跑通 bible（world/politics/characters）→ outline → beats → choices → writer 一章正文；gate 用脚本编辑器批准；`story/recap.md` 追加成功
- [x] Step 11 — 文档同步（README 命令表 / `AGENTS.md` 状态行 / `docs/README.md`）

### Post-v0.5 follow-up (2026-12-20)

- [x] Continuity `arc.yaml` stage validation — Planner packet carries `characterArcs`; plans may record `character_states`; `findArcStageDivergences` compares active chapter plans against current `arc.yaml.stage` (skips approved/canonized), surfaced through `delegate_to_continuity` investigate mode.
- [x] Performance (ADR-0015 Q46–Q47) — local-first wiki ranking (LLM rerank opt-in via `rerank: true`), parsed embedding cache + cached FTS statements, real-snapshot column maps fixed (`writing_patterns.description` / `language`, `prompts.prompt_key`), single-pass `findDivergences`, mtime/size-validated chapter + arc caches. Measured: local `searchWiki` ~2.4 ms warm vs 77 ms cold, `findDivergences` 50 chars × 500 chapters ~64 ms → 1.5 ms, arc check 500 chapters ~12 ms → 1.2 ms warm.
- [x] Dead-code removal + consolidation — shared stage/command/tool/agent/corpus/wiki helpers; removed unused exports; compressed every subsystem. Source (extensions + scripts TS): 11,111 → ~7,700 lines (−31%); behavior unchanged, 622/622 tests green.

---

## Milestone: v0.8.0 — pstack 式产品迁移（已完成）

**Status:** 已完成（`package.json` / `package-lock.json` 版本已置为 `0.8.0`；ADR-0016 accepted；668/668 passing）
**Started:** 2026-12-20
**Design doc:** [docs/plans/2026-12-20-pstack-product-migration-design.md](../docs/plans/2026-12-20-pstack-product-migration-design.md)
**ADR:** [docs/adr/0016-pstack-product-migration.md](../docs/adr/0016-pstack-product-migration.md)（Q48–Q54）
**Baseline:** 622/622 passing (58 files)
**Current:** 668/668 passing (74 files)

### 目标范围

- 迁往 `packages/core` + `novel` CLI + 薄 adapter（pi / skills）；pi 插件保留为 adapter。
- 每个 novel repo 增加 `state/project-status.yaml`（项目 / 卷 / 章节状态）。
- 增加 `producer` / `qc` 模型角色隔离、质量报告与门禁。
- 每步输出 JSON `StepResult` + HTML（模板 `templates/steps/`），交互式弹出浏览器。
- `novel status --serve` 简易实时状态页（Node 内置 http + 原生 HTML/JS 轮询），无前端框架。

### 阶段

- [x] 0 — 设计评审 + ADR-0016（Q48–Q54）
- [x] 1 — core 抽离 + adapter 接口（已迁入 workflow/editor/novel/schemas+canon+context+continuity、orchestrator/route、stages corpus/artifacts/template-refs、wiki db/fts/vector/cache/prompt/schema、i18n 全部纯模块、state/path-resolver；`packages/core/adapters.ts` 已定义 Model/Editor/Browser/RuntimeEnv；剩余 pi 耦合的 `requires-state`、stage runner/agents/commands 待 adapter 化）
- [x] 2 — 项目/卷/章节状态文件 v1（core + CLI `novel status rebuild/--json/--html/serve` 已落地；pi stage 命令与 `/novel write` 已自动刷新 status；agent 直写章节状态待接）
- [x] 3 — 生产/质控模型隔离与评分门禁（core `quality.ts`/`quality-runner.ts`/`quality-gate.ts`、`config/models.yaml`、pi `delegate_to_quality` + `/novel approve`、CLI `novel quality` + `novel approve`、`prompts/stages/quality.md` 已落地）
- [x] 4 — 步骤 HTML 模板与弹出（`templates/steps/*`、`StepResult` renderer、`writeStepOutput`、`openInBrowser` 已落地；bible/outline/beats/choices 命令与 planner/writer/critic/continuity/quality 工具均已输出 HTML）
- [x] 5 — 实时状态页（`novel status --serve` + 原生 HTML/JS 轮询 + `--html` 静态快照）
- [x] 6 — pstack adapter + `novel` CLI 收口（`novel status/quality/approve/write/bible/outline/beats/choices`、`packages/adapters/pi/model-runtime.ts`、`packages/adapters/pi/stage-context.ts`、skills 矩阵 `novel` / `novel-stages` / `novel-quality`、agents 入口 `packages/adapters/agents/`、pi adapter README 已落地；`packages/core/workflow/write.ts` 已承接 `/novel write` 核心逻辑；`packages/core/agents/reporting.ts`、`packages/core/wiki/template-refs.ts`、`packages/core/novel/requires-state.ts`、`packages/core/wiki/context.ts`、`packages/core/wiki/search.ts`、`packages/core/wiki/inject.ts`、`packages/core/agents/writer.ts`、`packages/core/agents/critic.ts`、`packages/core/agents/continuity.ts`、`packages/core/agents/planner.ts`、`packages/core/stages/planner-gate.ts`、`packages/core/orchestrator/director.ts` 已抽离；CLI 已补齐 `novel plan/draft/review/continuity`；`packages/core/i18n/resolve.ts`、`packages/core/stages/common.ts`（纯 stage 校验/摘要/门禁 helper）、`packages/core/stages/runtime.ts`、`packages/core/stages/bible.ts`、`packages/core/stages/outline.ts`、`packages/core/stages/beats.ts`、`packages/core/stages/choices.ts`（四个 stage runner）、`packages/core/commands/common.ts`（参数解析/StepResult/标签 helper）、`packages/core/agents/common.ts`（工具元数据/结果文本 helper）已抽离；剩余逐模块 adapter 化）
- [x] 7 — 文档同步与发布（`docs/migration-v0.8.0.md` 迁移指南与 docs 索引已落地；`novel --version` / `-v`、CLI 版本测试、`novel write` CLI 集成测试、`npm run release:check` 预检脚本已落地并预检通过（v0.8.0）；剩余旧重复实现清理）

---

## Post-v0.8.0 follow-up (2026-12-20)

- [x] Model role chains with deterministic failover — `roles.<role>` in `config/models.yaml` is now an ordered candidate list (`schema_version: 2`, parsed into `RoleChain {primary, fallbacks}`); `packages/core/model-chain.ts` (`runWithModelChain` / `findFirstAvailable`) falls through on any candidate failure (auth / balance / network / missing model) and raises `MODEL_CHAIN_EXHAUSTED` only when the whole chain fails; a top-level `retry_wait_seconds` line sets the delay between failover attempts (default 0; no wait after the final failure); the qc chain auto-excludes producer overlaps so no failover pair violates `QC_SAME_MODEL`; stage commands select the first producer model present in the registry; quality reports and step HTML record the qc model actually used.

- [x] Wiki corpus snapshot vendored into the repo — copied the wst snapshot to `data/scribe-2026-08-07-authorconsole-restore.db` (12 MB, read-only); `DEFAULT_WIKI_DB_PATH` in `packages/core/wiki/db.ts` now resolves repo-relative via `import.meta.url`, removing the machine-specific absolute path; `wikiDbPath` in `.pi/settings.json` remains the override for alternate corpora.
