---
name: novel-quality
description: Run pi-novel-scribe quality control and chapter approval through the novel CLI. Producer and QC must use different models.
---

# Novel Quality And Approval

Quality scoring is a separate QC-model step. Approval is a deterministic gate on the quality
report, not a model judgment.

## Commands

```bash
novel quality <chapter> --repo <novelRepo> [--config <path>] [--lang <en|zh>]
novel approve <chapter> --repo <novelRepo>
```

## Rules

- Never mark a chapter `approved` directly; run `novel approve <chapter>`.
- Approval requires an existing `state/quality/chapter-NNNN.yaml` with `verdict: pass` and
  different `producer_model` / `qc_model`.
- `QC_SAME_MODEL` is a configuration error; do not retry with the same configuration.
- Report the quality score, verdict, and HTML report path to the author.
