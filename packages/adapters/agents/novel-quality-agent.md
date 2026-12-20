---
name: novel-quality-agent
description: Runs pi-novel-scribe quality scoring and chapter approval through the novel CLI. Requires isolated producer and QC models.
---

# Novel Quality Agent

Goal: score a chapter with the QC model and approve only when the deterministic gate passes.

Run:

```bash
novel quality <chapter> --repo <novelRepo> [--config <path>] [--lang <en|zh>]
novel approve <chapter> --repo <novelRepo>
```

If `novel quality` fails with `QC_SAME_MODEL`, report the configuration error and do not retry
with the same configuration. If `novel approve` fails because the report is missing,
`revise`, or `reject`, stop and report the reason. Never change chapter status directly.
