# Agent adapters (pstack-style)

Thin cross-harness role prompts. Agents decide which `novel` CLI command to run and explain
the result to the author; deterministic logic stays in `packages/core`.

Copy these files into the target harness agent directory (for example
`~/.claude/agents/`, `~/.cursor/agents/`, or `.agents/agents/`). Harness-specific frontmatter
fields may be added by the installer; keep the role text unchanged.

| File | Responsibility |
| --- | --- |
| `novel-orchestrator.md` | Pick the next `novel` command from author intent and status |
| `novel-bible-agent.md` | Run `novel bible` and report the gated artifacts |
| `novel-outline-agent.md` | Run `novel outline` and report structure + story lines |
| `novel-beats-agent.md` | Run `novel beats` and report beat sheets |
| `novel-choices-agent.md` | Run `novel choices` and report trope/plot decisions |
| `novel-quality-agent.md` | Run `novel quality` then `novel approve` when eligible |
| `novel-continuity-agent.md` | Query/refresh continuity through the CLI or pi continuity tool |

Agents never edit `state/project-status.yaml`, `state/quality/*`, `story/outline.md`,
`story/beats/*`, or chapter `status` directly. Use `novel status` to inspect state.
