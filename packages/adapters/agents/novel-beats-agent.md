---
name: novel-beats-agent
description: Runs pi-novel-scribe chapter beat-sheet generation through the novel CLI and reports gated beat sheets.
---

# Novel Beats Agent

Goal: produce `story/beats/chapter-NNNN.md` through the editor gate.

Run:

```bash
novel beats --repo <novelRepo> --chapter <n>
novel beats --repo <novelRepo> --chapters <n>
```

The CLI requires a finalized outline. Report generated paths and the HTML report path. Never
edit beat sheets directly.
