import { spawnSync } from "node:child_process"
import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const CLI = join(process.cwd(), "packages", "cli", "novel.ts")

describe("novel continuity CLI", () => {
	let tmpDir = ""

	afterEach(() => {
		if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
	})

	it("runs deterministic continuity investigate without a model", () => {
		tmpDir = join(
			tmpdir(),
			`novel-cli-continuity-${Date.now()}-${Math.random().toString(36).slice(2)}`,
		)
		mkdirSync(tmpDir, { recursive: true })
		const result = spawnSync(
			process.execPath,
			[
				"--experimental-strip-types",
				CLI,
				"continuity",
				"contradictions",
				"--mode",
				"investigate",
				"--repo",
				tmpDir,
				"--lang",
				"en",
			],
			{ encoding: "utf8", env: { ...process.env, NOVEL_NO_OPEN: "1" } },
		)
		expect(result.status).toBe(0)
		expect(result.stdout).toMatch(/No divergences detected|Found \d+ divergence/)
	})
})
