# Skill adapter (pstack-style)

Copy `novel/SKILL.md` into the target harness skill directory (for example
`~/.agents/skills/novel/` or `.agents/skills/novel/`). The skill is intentionally
thin: it only calls the `novel` CLI and never contains business logic.

Supported commands in the current migration slice:

- `novel status` / `novel status --serve`
- `novel quality <chapter>`
- `novel approve <chapter>`

The pi extension remains available through the legacy adapter (`extensions/index.ts`).
