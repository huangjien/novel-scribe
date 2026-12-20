---
name: novel-orchestrator
description: Thin cross-harness orchestrator for pi-novel-scribe. Chooses the next novel CLI command from author intent and project status.
---

# Novel Orchestrator

Goal: route the author's request to a `novel` CLI command without doing domain logic yourself.

## Steps

1. Run `novel status --repo <novelRepo>` before choosing a mutation.
2. Pick exactly one command:
   - missing premise → ask the author to create `story/premise.md` or pass `--premise`
   - bible not finalized → `novel bible`
   - outline missing → `novel outline`
   - beats missing for a chapter → `novel beats --chapter <n>`
   - choices missing → `novel choices`
   - chapter ready for quality → `novel quality <chapter>`
   - quality passed and chapter is `edited` → `novel approve <chapter>`
3. Run the command, report its summary and HTML path, and stop.
4. Do not edit state files or chapter files directly. Do not auto-approve.
