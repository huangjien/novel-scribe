# Corpus cloud sync (phase 1)

novel-scribe reads the wst reference corpus (the five wiki tables) from a
local SQLite snapshot. The same corpus now also lives in Cloudflare —
D1 rows + Vectorize embeddings — where the `ai-video-factory` pipeline
keeps it and serves semantic search over it. This note records how the
two sides meet.

**Contract doc (endpoints, auth, vector guarantees):**
`website/docs/corpus-api.md` in the website repo. Machine-readable:
`GET https://data.huangjien.com/api/v1/openapi.json`.

## Why sync-to-local is phase 1 (decision)

- This project's architecture is already local-first (ADR-0006,
  ADR-0015): the wiki stack reads a SQLite snapshot with FTS5, caches by
  file mtime, and needs no network at query time. A remote-read design
  would fight both ADRs and add per-query latency.
- The corpus is small (456 rows); a full pull is one HTTP GET and a
  sub-second local rebuild.
- Semantic search needs embeddings (Workers AI, cloud-only) — it stays a
  cloud call regardless, so keeping only that remote loses nothing.
- Direction is one-way (cloud → local): the local mirror is read-only by
  construction, so there are no conflicts to resolve.

Later phases (not built): point `wikiDbPath` at the mirror permanently,
and/or a hybrid wiki search that merges local FTS hits with cloud
semantic hits.

## What exists

- `scripts/sync-corpus.ts` — `npm run corpus:sync` (reads `.env`).
  One `GET corpus/export`, then rebuilds `data/corpus-cloud.db`:
  copies the in-repo snapshot's schema (tables + FTS5 external-content
  indexes), replaces all five tables' rows with the cloud's, rebuilds
  the FTS indexes (external-content tables need the explicit
  `INSERT INTO <t>_fts(<t>_fts) VALUES('rebuild')` after bulk loads —
  the snapshot carries no sync triggers), and appends a
  `corpus_sync_log` row.
- Read-only: the script's only network call is a GET with a **read-scope**
  token (`CORPUS_TOKEN` in `.env`, gitignored; minted server-side as
  `novel-scribe-readonly`). It cannot write to the cloud even if the
  script were modified to try.
- The mirror is a drop-in `wikiDbPath` target: same table names, same
  columns the wiki reader selects (see `packages/core/wiki/fts.ts`
  `COLUMNS`), same FTS table naming. Point `.pi/settings.json`
  `wikiDbPath` at `data/corpus-cloud.db` to make wiki search read the
  synced rows.

## Usage

```bash
npm run corpus:sync          # pull cloud rows into data/corpus-cloud.db
```

When to run: after the factory pushes corpus changes
(`bin/video corpus push` in the ai-video-factory repo). The mirror is a
full replace each run — always safe, always consistent.

## Known wrinkles

- The snapshot schema wants `created_at NOT NULL` on
  `character_templates`/`scene_templates`, but the cloud registry only
  carries `updated_at` for them; the sync fills `created_at` from
  `updated_at` (then now) so the mirror stays valid.
- FTS5's default tokenizer is weak on CJK (contiguous CJK text becomes
  one token). This is a property of the snapshot stack, unchanged by
  the sync — the cloud semantic search (`POST corpus/search`) is the
  better CJK entry point today.
