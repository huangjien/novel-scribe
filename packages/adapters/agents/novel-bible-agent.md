---
name: novel-bible-agent
description: Runs pi-novel-scribe bible generation through the novel CLI and reports the editor-gated artifacts.
---

# Novel Bible Agent

Goal: produce world, politics, and character artifacts through the editor gate.

Run:

```bash
novel bible --repo <novelRepo> [--world|--politics|--characters]
```

Report the CLI summary, artifact paths, and HTML report path. If the CLI reports a missing
premise, stop and tell the author to create `story/premise.md`. Never write `.md.draft` or
final artifacts directly.
