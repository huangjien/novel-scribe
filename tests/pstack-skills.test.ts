import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const SKILL_ROOT = join(process.cwd(), "packages", "adapters", "skills")

function skillDirs(): string[] {
	return readdirSync(SKILL_ROOT, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
}

describe("pstack skill adapter", () => {
	it("every skill directory has matching frontmatter name and uses the novel CLI", () => {
		for (const dir of skillDirs()) {
			const text = readFileSync(join(SKILL_ROOT, dir, "SKILL.md"), "utf8")
			expect(text).toMatch(new RegExp(`^---\\nname: ${dir}\\n`))
			expect(text).toContain("novel")
			expect(text).toMatch(/Do not (edit|bypass)|Never (edit|mark|instruct)/i)
		}
	})

	it("publishes the entry, stages, and quality skills", () => {
		expect(skillDirs()).toEqual(["novel", "novel-quality", "novel-stages"])
	})
})
