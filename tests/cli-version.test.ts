import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const CLI = join(process.cwd(), "packages", "cli", "novel.ts")

function runCli(args: readonly string[]) {
	return spawnSync(process.execPath, ["--experimental-strip-types", CLI, ...args], {
		encoding: "utf8",
		env: { ...process.env, NOVEL_NO_OPEN: "1" },
	})
}

describe("novel CLI version", () => {
	it("prints the package version for --version and -v", () => {
		const version = (
			JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
				version: string
			}
		).version
		for (const flag of ["--version", "-v"]) {
			const result = runCli([flag])
			expect(result.status).toBe(0)
			expect(result.stdout.trim()).toBe(version)
		}
	})

	it("lists the product commands in --help", () => {
		const result = runCli(["--help"])
		expect(result.status).toBe(0)
		for (const command of [
			"status",
			"write",
			"plan",
			"draft",
			"review",
			"continuity",
			"bible",
			"outline",
			"beats",
			"choices",
			"quality",
			"approve",
		]) {
			expect(result.stdout).toContain(`novel ${command}`)
		}
	})
})
