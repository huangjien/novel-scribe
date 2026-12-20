import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const tempDirs: string[] = []
const cliPath = resolve(process.cwd(), "packages/cli/novel.ts")

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-cli-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	writeFileSync(join(dir, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\ntext\n", "utf8")
	return dir
}

function runCli(args: readonly string[]): string {
	return execFileSync(process.execPath, ["--experimental-strip-types", cliPath, ...args], {
		encoding: "utf8",
	})
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("novel status CLI", () => {
	it("rebuilds, prints JSON, and writes a static HTML snapshot", () => {
		const repo = tempRepo()
		const rebuilt = runCli(["status", "rebuild", "--repo", repo])
		expect(rebuilt).toContain("current_chapter: 0001")
		const json = JSON.parse(runCli(["status", "--repo", repo, "--json"])) as {
			project: { current_chapter: string }
		}
		expect(json.project.current_chapter).toBe("0001")
		const html = runCli(["status", "--repo", repo, "--html"])
		expect(html).toContain("html:")
		expect(existsSync(join(repo, "state", "status.html"))).toBe(true)
	})
})
