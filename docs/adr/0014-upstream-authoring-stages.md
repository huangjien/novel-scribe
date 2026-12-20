# ADR-0014: v0.5 — upstream authoring stages (bible / outline / beats / choices) + lookup_wst_prompt

**Status:** Accepted
**Date:** 2026-12-20
**Authors:** pi-novel-scribe (v0.5 planning)
**Decisions:** Q39 (upstream stages live here; video repo bridges only), Q40 (local stage prompts + runtime wst lookup), Q41 (editor gate via `openApprovalGate`, draft suffix follows artifact), Q42 (upstream products are authored state), Q43 (upstream review level = Q8 editor gate, level 2 ask), Q44 (`template_refs` on every upstream artifact), Q45 (rolling recap is authored state, Writer appends)

**Design:** [docs/plans/2026-12-20-upstream-authoring-stages-design.md](../plans/2026-12-20-upstream-authoring-stages-design.md)

## Context

v0.4 closed at 390/390 tests (measured 2026-12-20, 34 test files), Q1–Q38 locked, 13 ADRs accepted. The chapter-level pipeline (planner → writer → critic → continuity → canon gate) exists. The wst SQLite corpus is already read through `extensions/wiki/db.ts` (`wiki_search`). What is missing is the upstream layer (world, politics, characters, outline, beat sheets, tropes and plot choices) and the runtime prompt lookup that ADR-0013 Q38 deferred to v0.5+.

Corpus facts measured against the snapshot `scribe-2026-08-07-authorconsole-restore.db`. Row content is identical to the live `.scribe/scribe.db`; the live `writing_patterns` only adds three generated columns.

| table | rows | shape notes |
| --- | --- | --- |
| `writing_patterns` | 338 | all `language='zh'`; `genre` / `tags` / `suitable_scenes` live in `usage_rules` JSON; snapshot has no generated columns |
| `character_templates` | 49 | content is Chinese; `language_code` says 48 `en` + 1 `zh`, so the column cannot drive filtering |
| `story_lines` | 13 | 6 `en` + 7 `zh`; the same structures appear in both languages |
| `scene_templates` | 30 | no category column; 9 physical, 21 historical / military / political; `scene_synopses` empty for all 30, content is in `scene_summaries` |
| `prompts` | 26 | 16 distinct keys; `system.snowflake_page` has `en` 2644 and `zh` 1248 chars; some keys are single-language; `system.snowflake.expanded_sysnopsis` is a typo key in `zh` |

Archetypes live as files in the wst repo (`data/archetypes/<lang>/*.yaml`), not in the DB. `resolveWikiDbPath()` does not resolve that directory, and the `zh-CN` / `zh-TW` files still carry English `core_traits`. They are not connected in v0.5.

## Decision

### 1. Where the stages live (Q39)

Four upstream stages and the `lookup_wst_prompt` tool live in pi-novel-scribe: `/novel bible` (world / politics / characters), `/novel outline`, `/novel beats`, `/novel choices`. ai-video-factory implements only the video bridge (`video novel-story <novel-repo>`) against the file contract in design §8. It does not copy wst corpus rows and does not rebuild a writing pipeline.

### 2. Prompt sourcing (Q40)

Every stage has a local Markdown prompt at `prompts/stages/<stage>.md` (en) and `prompts/zh/stages/<stage>.md` (zh), using the v0.4 eight-section template. When a stage needs a key that exists in wst (outline uses `system.snowflake_page`), it calls `lookup_wst_prompt` at runtime. If the lookup returns `found: false`, the stage continues with its local prompt and attaches a warning; it does not throw. The 26 wst rows are not copied into `prompts/`.

`lookup_wst_prompt(prompt_key, language)` returns a discriminated union:

```ts
type LookupWstPromptResult =
  | { found: true; prompt_key: string; language: "en" | "zh"; content: string; source: string }
  | { found: false; reason: "missing_key" | "db_unavailable"; available_keys: readonly string[] }
```

`source` is the resolved wiki DB path. `available_keys` is the distinct `prompt_key` set read from the DB, never a hardcoded list. Language resolution tries the requested language, then the other language, and falls back to `en` per ADR-0007; the returned `language` is the row that was actually used. A missing DB file or open failure returns `db_unavailable` with an empty list.

The prompt registry in `extensions/i18n/prompts.ts` exports `AGENT_NAMES`, adds `STAGE_NAMES = ["bible", "outline", "beats", "choices"]`, and `loadStagePrompt(stage, lang)`. `tests/prompt-registry.test.ts` asserts the disk sets equal the manifests and lands after all four stage prompt files exist.

### 3. Approval gate (Q41)

Upstream stages reuse `openApprovalGate()` from `extensions/editor/gate.ts`. They do not invent a new approval flow and do not use `canon_approve`, which is bound to `state/canon-changes/*.yaml.draft` and `applyCanonChange`. Draft suffix follows the artifact: `.md.draft` for Markdown (`world.md.draft`, `outline.md.draft`, `chapter-NNNN.md.draft`) and `.yaml.draft` for YAML. Save approves (drop `.draft`), no change approves as stated, and quitting without saving deletes the draft.

Stage prerequisites are checked before any LLM call:

- `/novel outline` requires finalized bible files (`world/world.md`, `world/politics.md`, `characters/*/profile.yaml`, none with `.draft`).
- `/novel beats` requires finalized `story/outline.md`.
- `/novel choices` requires `story/premise.md`.

The planner gate is active only when `story/beats/` exists. Then `delegate_to_planner` requires a finalized `story/beats/chapter-NNNN.md` for every target chapter, and `chapters > 1` also requires `story/outline.md`. Repos without `story/beats/` keep current behavior.

`world/world.md` and `world/politics.md` are sources for `state/world-truth.yaml`, not copies. `/novel bible` generates `state/world-truth.yaml.draft` with violation-checkable facts only. Save promotes it; quitting without saving discards it.

### 4. Authored state, not canon (Q42)

Upstream products are authored state and do not enter the Canon Change flow. Only a world fact that enters approved prose goes through `canon_propose`, as ADR-0002 requires.

### 5. Review level (Q43)

Upstream stages use the Q8 editor gate, which `CONTEXT.md` defines as level 2 (ask). Level 3 (explicit approval) stays on chapter-level changes. Repo `AGENTS.md` currently describes `1 notify` as opening the editor, which conflicts with `CONTEXT.md` Q8. That wording is a separate doc fix tracked in design §11 and is not changed by this ADR.

### 6. Template references (Q44)

Every upstream artifact records `template_refs` using the Q22 `TemplateRef` shape (`table` / `id` / `how_used`). Markdown artifacts carry it in frontmatter; YAML artifacts carry it at the top level.

### 7. Rolling recap (Q45)

`story/recap.md` is authored state, not canon. `delegate_to_writer` appends one recap entry (≤200 chars) after `mergeProseIntoChapter`. The author can edit it, and no approval gate is attached. Context assembly includes the recap tail (≤800 chars). Total per-call upstream context is capped around 6K chars; each corpus reference is truncated to ≤600 chars.

## Implementation impact

| File / area | Change |
| --- | --- |
| `extensions/wiki/prompt.ts` | new: `lookup_wst_prompt` query logic over the `prompts` table |
| `extensions/tools/` + `extensions/index.ts` | new tool registration with `promptSnippet`, `promptGuidelines`, en/zh strings |
| `extensions/stages/` | new: stage modules for bible / outline / beats / choices |
| `extensions/index.ts` | explicit `/novel` subcommands for the four stages |
| `config/route.yaml` | four stage intents |
| `extensions/i18n/prompts.ts` | export `AGENT_NAMES`; add `STAGE_NAMES` + `loadStagePrompt` |
| `prompts/stages/{bible,outline,beats,choices}.md` + `prompts/zh/stages/` | new stage prompts (eight-section template) |
| `extensions/agents/planner.ts` | optional planner gate when `story/beats/` exists; upstream context |
| `extensions/agents/writer.ts` | bible / beats / recap context; recap append after prose merge |
| `tests/prompt-registry.test.ts` | new: orphan prompt detection |
| `tests/upstream.test.ts` + `tests/_helpers/upstreamFixture.ts` | new: offline stage chain and gate tests |
| `evals/` + `scripts/prompt-eval.ts` | new: two-layer prompt eval (design P3) |
| `CONTEXT.md` | new upstream terms in Term / _Avoid_ format (design P6) |

## Consequences

**Positive**

- The author gets an upstream workflow that uses the same corpus, editor gate, and authored-state model as the chapter pipeline.
- Prompt lookup stays runtime-only; no duplicated wst prompt rows.
- Gate activation is opt-in via `story/beats/`, so existing repos and tests keep working.
- `lookup_wst_prompt` never throws and always returns a shaped result, which lets stages degrade to local prompts cleanly.

**Negative**

- Writer and Planner gain new context inputs and code paths (`recap` append, planner gate), so their tests need updating where behavior changes.
- Four new command handlers, route intents, i18n strings, and stage prompts add surface area.
- Upstream stages need the wst snapshot for corpus-backed output; without it they degrade to local prompts and warnings.
- `writing_patterns` has no English rows, so `/novel choices` returns no pattern candidates for English novels unless a new source is added later.

## Alternatives considered

- **(a) Put upstream stages in ai-video-factory.** Rejected: would duplicate the corpus and rebuild the agent and gate loop (design §6 C).
- **(b) Write all 26 wst prompts into `prompts/`.** Rejected: violates ADR-0013 §3 single-source rule and goes stale on wst renames.
- **(c) Treat upstream products as canon changes.** Rejected: contradicts ADR-0002 authored-state separation.
- **(d) Enforce the planner gate unconditionally.** Rejected: breaks existing demo repos and tests; opt-in via `story/beats/` keeps them working.

## Deferred and known gaps

- Archetypes are not connected in v0.5: `resolveWikiDbPath()` does not resolve their directory, and the `zh-CN` / `zh-TW` files contain English `core_traits`.
- Continuity checking `arc.yaml` stage against chapter plans is deferred to a later milestone.
- `AGENTS.md` approval-level wording (`1 notify` = open editor) conflicts with `CONTEXT.md` Q8 and needs a separate fix.
- `scene_templates` has no world-building or polity rows; polity templates must be authored as data later.

## Locked decisions

- **Q39 — Upstream stages live in pi-novel-scribe.** Four stages (bible / outline / beats / choices) plus `lookup_wst_prompt`; ai-video-factory only bridges finished chapters. (Locked 2026-12-20)
- **Q40 — Local stage prompts plus runtime wst lookup.** `prompts/stages/<stage>.md` for every stage; wst keys queried via `lookup_wst_prompt` with soft fallback; do not copy the 26 rows. (Locked 2026-12-20)
- **Q41 — Editor gate reuse with artifact-matched draft suffix.** `openApprovalGate()`, `.md.draft` / `.yaml.draft`, save = approve, no change = approve-as-stated, no save = rollback; not `canon_approve`. (Locked 2026-12-20)
- **Q42 — Upstream products are authored state.** They stay outside the Canon Change flow; facts entering prose use `canon_propose`. (Locked 2026-12-20)
- **Q43 — Upstream review level = Q8 editor gate (level 2 ask).** Level 3 stays at chapter level; the `AGENTS.md` wording conflict is tracked separately. (Locked 2026-12-20)
- **Q44 — Every upstream artifact records `template_refs`.** Same `TemplateRef` shape as Q22; frontmatter for Markdown, top level for YAML. (Locked 2026-12-20)
- **Q45 — Rolling recap is authored state.** `story/recap.md`, appended by Writer after each chapter, human-editable, no approval gate. (Locked 2026-12-20)
