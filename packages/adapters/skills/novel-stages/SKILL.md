---
name: novel-stages
description: Run pi-novel-scribe upstream authoring stages through the novel CLI (bible, outline, beats, choices). Never edit stage artifacts directly.
---

# Novel Upstream Stages

Call the CLI for every upstream stage. Each stage writes drafts through the editor gate and
promotes every artifact only after the author saves it.

## Steps

1. `/novel bible` — run `novel bible --repo <novelRepo> --world|--politics|--characters`.
2. `/novel outline` — run `novel outline --repo <novelRepo> [--structure <id>]`.
3. `/novel beats` — after outline is approved, run `novel beats --repo <novelRepo> --chapter <n>`
   or `--chapters <n>`.
4. `/novel choices` — run `novel choices --repo <novelRepo> [--tropes|--plot]`.

## Rules

- Do not bypass the editor gate by writing `.md` / `.yaml` artifacts directly.
- If a prerequisite is missing, report the CLI error and stop; do not fabricate the missing file.
- The HTML report path printed by the CLI is the review surface for the author.
- Never copy wst corpus rows into the novel repo.
