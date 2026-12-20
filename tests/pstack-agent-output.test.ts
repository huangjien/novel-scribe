import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { registerContinuityAgent } from "../extensions/agents/continuity.ts"
import { PROJECT_STATUS_PATH } from "../packages/core/status.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

const tempDirs: string[] = []

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-agent-output-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	writeFileSync(
		join(dir, "chapters", "0001.md"),
		"---\nchapter: 1\nstatus: approved\nlanguage: en\n---\n\n@scene id=s1 pov=sara\n\nSara sees the light.",
		"utf8",
	)
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("agent tool output wiring", () => {
	it("writes continuity HTML and refreshes project status", async () => {
		const repo = tempRepo()
		const pi = makeFakePi()
		registerContinuityAgent(pi)
		await pi
			.get("delegate_to_continuity")
			.execute(
				"c",
				{ query: "what does sara know", mode: "inspect", character: "sara" },
				undefined,
				undefined,
				makeFakeCtx({ cwd: repo }),
			)
		expect(existsSync(join(repo, PROJECT_STATUS_PATH))).toBe(true)
		const runsDir = join(repo, "state", "runs")
		const runIds = readdirSync(runsDir)
		expect(runIds.length).toBe(1)
		const files = readdirSync(join(runsDir, runIds[0] ?? "")).sort()
		expect(files).toEqual(["continuity.html", "continuity.json"])
	})
})
