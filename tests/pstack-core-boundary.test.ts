import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

function collectTsFiles(root: string): string[] {
	const files: string[] = []
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		const path = join(root, entry.name)
		if (entry.isDirectory()) files.push(...collectTsFiles(path))
		else if (entry.name.endsWith(".ts")) files.push(path)
	}
	return files
}

describe("core boundary", () => {
	it("packages/core has no pi or harness imports", () => {
		const root = join(process.cwd(), "packages", "core")
		const offenders = collectTsFiles(root).filter((file) => {
			const text = readFileSync(file, "utf8")
			return text.includes("@earendil-works") || text.includes("pi-coding-agent")
		})
		expect(offenders).toEqual([])
	})
})
