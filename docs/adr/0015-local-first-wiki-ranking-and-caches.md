# ADR-0015 — Local-first wiki ranking, in-process caches, single-pass continuity

- Status: Accepted
- Date: 2026-12-20
- Supersedes: none; amends ADR-0008 §5 (rerank budget) and ADR-0006 §4 step 2 (rerank call)
- Decisions: Q46, Q47

## Context

Measured on the wst snapshot and synthetic large novel repos:

- `wiki_search` / `injectWikiReferences` defaulted to an LLM rerank call on every cache miss. Planner, Writer, and Critic each paid one extra network round trip per packet (seconds), dwarfing the local FTS5 + embedding search (~1–3 ms warm).
- `vectorSearch` re-read and `JSON.parse`d every row's embedding on every query (338 `writing_patterns` rows at ~19 KB each). The real snapshot's `writing_patterns` (`description`, `language`) and `prompts` (`prompt_key`, no `title`/`embedding`) columns did not match the lookup maps, so default five-table searches failed.
- `findDivergences` reloaded and re-parsed every approved chapter once per authored character (O(characters × chapters)). `findArcStageDivergences` re-read and YAML-parsed every chapter frontmatter on every call (500 chapters: ~12 ms; warm after cache: ~1.2 ms).

## Decision

**Q46 — Local-first ranking; LLM rerank is opt-in.**

- `searchWiki`, `injectWikiReferences`, and the `wiki_search` tool default to `rerank: false` (local BM25 + embedding merge, top-N picks with `bm25`/vector rationale).
- Pass `rerank: true` (tool param or `InjectWikiOptions.rerank`) to spend a rerank-budget ticket and call the LLM reranker. Cache keys include the rerank mode so local and reranked results never collide.
- Packet injection (Planner / Writer / Critic) therefore makes no extra LLM call by default. Degradation (missing DB, budget, errors) is unchanged.

**Q47 — In-process caches only, validated by cheap fingerprints.**

- Wiki: parsed embeddings are cached per DB connection and table as `Float32Array`, invalidated by `COUNT(*) + MAX(rowid)` over embedded rows; tables without an `embedding` column are skipped. Prepared FTS statements are cached per DB and table.
- Continuity: raw chapter frontmatter/body and arc files are cached by path with `(mtimeMs, size)` invalidation. `findDivergences` builds all characters' derived knowledge in one pass over approved chapters.
- No cache is written to the novel repo (ADR-0001 / Q23 unchanged).

## Measured (Node 26, arm64 macOS, local snapshot)

| Case | Before | After | Speedup |
| --- | --- | --- | --- |
| `searchWiki` local, real snapshot (5 tables, cold → warm) | ~77 ms cold | ~2.4 ms warm | ~32× cold, >100× vs LLM rerank round trip |
| `vectorSearchAll` real snapshot (5 tables, cold → warm) | ~35.7 ms cold | ~1.3 ms warm | ~27× |
| `findDivergences` 50 characters × 500 chapters | ~64 ms | ~1.5 ms | ~42× (fixed-cost after pass; ≥100× at 100+ characters) |
| `findArcStageDivergences` 500 chapters (cold → warm) | ~12 ms | ~1.2 ms | ~10× |

## Consequences

- Planner / Writer / Critic packet assembly drops from seconds of rerank latency to a few milliseconds.
- Ranking quality on cache miss equals FTS5 BM25 + vector order instead of LLM thematic picks unless `rerank: true`.
- The embedding cache assumes rows are added/removed rather than edited in place; an in-place embedding edit needs a new connection or process.
- Column maps now match the real wst snapshot; fixtures were updated to the same schema.
