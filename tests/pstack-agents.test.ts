import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const AGENT_ROOT = join(process.cwd(), "packages", "adapters", "agents")

function agentFiles(): string[] {
	return readdirSync(AGENT_ROOT)
		.filter((name) => name.endsWith(".md") && name !== "README.md")
		.sort()
}

describe("pstack agent adapter", () => {
	it("every agent file has frontmatter matching its filename and routes through novel", () => {
		for (const file of agentFiles()) {
			const name = file.slice(0, -3)
			const text = readFileSync(join(AGENT_ROOT, file), "utf8")
			expect(text).toMatch(new RegExp(`^---\\nname: ${name}\\n`))
			expect(text).toMatch(/novel|delegate_to_continuity/)
			expect(text).toMatch(/Never\s+(edit|write|change|invent)|Do not\s+(edit|write)/i)
		}
	})

	it("publishes orchestrator, stage, quality, and continuity agents", () => {
		expect(agentFiles()).toEqual([
			"novel-beats-agent.md",
			"novel-bible-agent.md",
			"novel-choices-agent.md",
			"novel-continuity-agent.md",
			"novel-orchestrator.md",
			"novel-outline-agent.md",
			"novel-quality-agent.md",
		])
	})
})
