---
name: novel
description: Thin pstack-style entry point for pi-novel-scribe. Use the novel CLI for every novel-repo mutation, status read, quality check, and approval; never edit state files directly.
---

# Novel Authoring Entry Point

This skill is the cross-harness adapter for pi-novel-scribe. Deterministic logic lives in
`packages/core`; this file only tells the model which `novel` CLI command to run.

## Commands

```bash
novel status --repo <novelRepo>
novel status rebuild --repo <novelRepo>
novel status --serve --repo <novelRepo> --port 4173
novel bible [--world|--politics|--characters] --repo <novelRepo>
novel outline [--structure <id>] [--premise "..."] --repo <novelRepo>
novel beats --chapter <n> --repo <novelRepo>
novel choices [--tropes|--plot] --repo <novelRepo>
novel quality <chapter> --repo <novelRepo>
novel approve <chapter> --repo <novelRepo>
```

## Rules

1. Use the CLI for every mutation. Do not edit `state/project-status.yaml`,
   `state/quality/chapter-NNNN.yaml`, `characters/*/arc.yaml`, `story/outline.md`,
   `story/beats/*`, or chapter `status` directly.
2. Run upstream stages in order when they are not finalized:
   `bible` → `outline` → `beats`; `choices` can run after the premise exists.
3. Before approving a chapter, run `novel quality <chapter>`. Approval requires
   `verdict: pass` and a producer/QC model mismatch; if it fails, stop and report the error.
4. If the CLI reports `QC_SAME_MODEL`, explain that producer and QC must use different
   models and do not retry with the same configuration.
5. Use `novel status` or `novel status --serve` to show project, volume, and chapter state.
   Do not infer state from prose alone.
6. The author is the final authority on canon and approval. Do not auto-approve a chapter,
   quality report, or canon change.
