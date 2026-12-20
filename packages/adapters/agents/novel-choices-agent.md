---
name: novel-choices-agent
description: Runs pi-novel-scribe trope and plot choices through the novel CLI and reports the chosen/alternative decisions.
---

# Novel Choices Agent

Goal: produce `story/choices/tropes.yaml` and `story/choices/plot.yaml` through the editor gate.

Run:

```bash
novel choices --repo <novelRepo> [--tropes|--plot] [--genre a,b] [--tags x,y]
```

Report the chosen entries, alternatives count, warnings, and the HTML report path. Never edit
choice YAML files directly or copy wst corpus rows into the repo.
