---
name: novel
description: Thin pstack-style adapter for pi-novel-scribe. Use the novel CLI for status, quality control, and approval; never edit novel repo state files directly.
---

# Novel Authoring Adapter

This skill is the cross-harness entry point for pi-novel-scribe. Business logic lives in
`packages/core`; this skill only invokes the `novel` CLI and reports results.

## Commands

```bash
novel status --repo <novelRepo>
novel status rebuild --repo <novelRepo>
novel status --serve --repo <novelRepo> --port 4173
novel quality <chapter> --repo <novelRepo>
novel approve <chapter> --repo <novelRepo>
```

## Rules

1. Use the CLI for every mutation. Do not edit `state/project-status.yaml`,
   `state/quality/chapter-NNNN.yaml`, or chapter `status` directly.
2. Before approving a chapter, run `novel quality <chapter>`. Approval requires
   `verdict: pass` and a producer/QC model mismatch; if it fails, stop and report
   the error.
3. If the CLI reports `QC_SAME_MODEL`, explain that producer and QC must use
   different models and do not retry with the same configuration.
4. Use `novel status` or `novel status --serve` to show current project, volume,
   and chapter state. Do not infer state from prose alone.
5. Follow the existing author-approval rule: the author is the final authority
   on canon and approval.
