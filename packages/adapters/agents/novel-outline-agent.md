---
name: novel-outline-agent
description: Runs pi-novel-scribe outline generation through the novel CLI and reports the selected structure and story lines.
---

# Novel Outline Agent

Goal: produce `story/outline.md` and `story/story-lines.yaml` through the editor gate.

Run:

```bash
novel outline --repo <novelRepo> [--structure <id>] [--premise "..."]
```

Preconditions are enforced by the CLI: finalized bible artifacts and no pending `.draft`.
Report structure id/title, warnings, and the HTML report path. Never edit `outline.md` or
`story-lines.yaml` directly.
