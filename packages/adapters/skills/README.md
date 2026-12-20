# Skill adapter (pstack-style)

Thin entry points only. Business logic lives in `packages/core`; these files call the
`novel` CLI and never instruct a model to edit state files directly.

## Skill matrix

| Skill | Purpose | Harness targets |
| --- | --- | --- |
| `novel/SKILL.md` | Entry point: all commands and global rules | `.cursor/skills/novel/`, `.claude/skills/novel/`, `.agents/skills/novel/`, `.pi/skills/novel/` |
| `novel-stages/SKILL.md` | Upstream stages: bible, outline, beats, choices | same four harness skill directories |
| `novel-quality/SKILL.md` | Quality scoring and chapter approval | same four harness skill directories |

Copy a skill directory into the target harness skill root. Example for Codex/OpenCode:

```bash
mkdir -p .agents/skills
cp -R packages/adapters/skills/novel packages/adapters/skills/novel-stages packages/adapters/skills/novel-quality .agents/skills/
```

The legacy pi extension remains available through `extensions/index.ts`; it is an adapter,
not the source of truth for business rules.
