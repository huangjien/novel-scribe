# v0.8.0 Migration Guide — pstack-style product

This guide maps the pre-0.8.0 pi-only workflow to the `core + novel CLI + adapters` layout introduced by ADR-0016.

## What changed

| Area | Before | v0.8.0 |
| --- | --- | --- |
| Product entry | pi extension `/novel` only | `packages/cli/novel.ts` plus thin `extensions/` pi adapter |
| Shared logic | `extensions/` contained business logic | deterministic domain logic under `packages/core/` |
| Project state | chapter frontmatter only | `state/project-status.yaml` read model for project, volume, and chapter state |
| Quality | critic review only | separate producer/QC model roles and `state/quality/chapter-NNNN.yaml` reports |
| Step output | text notifications | `state/runs/<run-id>/<step>.{json,html}` plus existing Markdown/YAML artifacts |
| Live view | pi status widget | `novel status --serve` simple HTML/JS page |
| Other harnesses | pi only | thin skills under `packages/adapters/skills/` and agents under `packages/adapters/agents/` |

## CLI

```bash
novel --help
novel status --repo <novelRepo>
novel status rebuild --repo <novelRepo>
novel status --serve --repo <novelRepo> --port 4173
novel write --repo <novelRepo>
novel plan <chapter> --repo <novelRepo> [--chapters <n>] [--scope "..."]
novel draft <chapter> --repo <novelRepo> [--input "..."]
novel review <chapter> --repo <novelRepo> [--rubric "..."]
novel continuity <query> --repo <novelRepo> [--mode inspect|investigate|refresh]
novel bible [--world|--politics|--characters] --repo <novelRepo>
novel outline [--structure <id>] --repo <novelRepo>
novel beats --chapter <n> --repo <novelRepo>
novel choices [--tropes|--plot] --repo <novelRepo>
novel quality <chapter> --repo <novelRepo>
novel approve <chapter> --repo <novelRepo>
```

`novel write` opens the next non-terminal chapter in `$VISUAL` / `$EDITOR`; saving is the approval gate. Stage commands write drafts through the same editor gate.

## Status file

`state/project-status.yaml` is a read model: chapter `status` remains authoritative in chapter frontmatter. Volume definitions are optional; without `story/volumes.yaml` a repository defaults to the `main` volume.

Rebuild an existing repository with:

```bash
novel status rebuild --repo <novelRepo>
```

The rebuild is idempotent and does not retroactively invalidate existing `approved` or `canonized` chapters.

## Quality model isolation

`config/models.yaml` (or `<novelRepo>/.novel/models.yaml`) defines each role as an **ordered candidate chain** (`schema_version: 2`). The first entry is the primary; any candidate failure (auth error, insufficient balance, network, model missing from the registry) falls through to the next; only when every candidate fails does the command raise `MODEL_CHAIN_EXHAUSTED` (the message lists the chain and the last error). Failover is deterministic code (`packages/core/model-chain.ts`).

```yaml
retry_wait_seconds: 10
roles:
  producer:
    - provider: deepseek
      model: deepseek-v4-pro
    - provider: minimax
      model: MiniMax-M3.1-Flash
  qc:
    - provider: zai
      model: glm-5.3-flash
    - provider: openai
      model: gpt-6-astra
```

A top-level `retry_wait_seconds` line sets how long to wait between failover attempts (default 0, no wait; the final failing candidate is never followed by a wait).

If the `producer` and `qc` primaries resolve to the same `(provider, model)`, the command fails closed with `QC_SAME_MODEL`; no quality report is written and no model call is made. The qc chain automatically excludes any candidate that also appears in the producer chain, so no failover combination can pair the producer with itself for QC. Stage commands pick the first producer model that exists in the registry.

`novel quality <chapter>` writes `state/quality/chapter-NNNN.yaml`. `novel approve <chapter>` requires a report with `verdict: pass` and separate producer/QC provenance.

## HTML output and live status

Every command writes a `StepResult` JSON and HTML file under `state/runs/<run-id>/`. Interactive runs open the HTML result; set `NOVEL_NO_OPEN=1` or run headless to skip the browser.

The status page uses Node's built-in HTTP server and native HTML/JS with no frontend build:

```bash
novel status --serve --repo <novelRepo> --port 4173
```

Optional static snapshot: `novel status --html --repo <novelRepo>` writes `state/status.html`.

## Using other harnesses

Copy the thin skills into the harness skill root, for example:

```bash
mkdir -p .agents/skills
cp -R packages/adapters/skills/novel packages/adapters/skills/novel-stages packages/adapters/skills/novel-quality .agents/skills/
```

Agent role prompts live under `packages/adapters/agents/`; copy them into the harness agent directory. Skills and agents call the `novel` CLI and never edit state files directly.

## Compatibility

- Existing pi `/novel` subcommands and tools remain available through `extensions/`.
- Existing tests and novel-repo layout remain valid; new files are additive.
- Stage runners still open the editor gate; do not bypass it with direct writes.
- Existing `approved` / `canonized` chapters without quality reports are not retroactively rejected.

## Remaining work

See the deferred list in `AGENTS.md` and milestone stage 7 in `.planning/STATE.md`. Remaining pi-coupled modules are being migrated incrementally; the CLI and skills are the preferred cross-harness path.
