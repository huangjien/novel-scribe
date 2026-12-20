# pi adapter

`extensions/` is the pi adapter layer. It registers tools and commands, resolves
`ctx.model` / `ctx.modelRegistry`, and forwards to `packages/core` and stage runners.
Business rules, state files, quality gates, and HTML rendering live in `packages/core`.

## Files

- `extensions/index.ts` — ExtensionAPI registration and `/novel` dispatch.
- `extensions/commands/*` — pi command handlers; stage commands refresh status and emit HTML.
- `extensions/tools/*` — pi tool wrappers (`delegate_to_*`).
- `packages/adapters/pi/model-runtime.ts` — creates pi `ModelRegistry` for CLI stage/quality commands.
- `packages/adapters/pi/stage-context.ts` — minimal pi `ExtensionCommandContext` for CLI stage commands.

## Compatibility

Existing `/novel` commands and pi tools remain available. New harnesses should use the
`novel` CLI and the skills under `packages/adapters/skills/` instead of depending on the pi
extension API.
