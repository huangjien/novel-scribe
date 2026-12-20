import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { afterEach, describe, expect, it } from "vitest"
import { makeStepResult, runStageCommand } from "../extensions/commands/common.ts"
import { PROJECT_STATUS_PATH } from "../packages/core/status.ts"

const tempDirs: string[] = []

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-stage-command-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("stage command output wiring", () => {
	it("rebuilds project status and writes HTML for a stage command", async () => {
		const repo = tempRepo()
		const notifications: { message: string; kind: string }[] = []
		const ctx = {
			cwd: repo,
			ui: {
				notify: (message: string, kind: string) => notifications.push({ message, kind }),
			},
		} as unknown as ExtensionCommandContext
		await runStageCommand(
			ctx,
			{ language: "en" },
			async () => ({ ok: true }),
			() => {},
			{
				step: "status",
				build: (_result, _lang, repoPath) =>
					makeStepResult({
						step: "status",
						repoPath,
						status: "ok",
						summary: "stage complete",
						artifacts: [],
						sections: [],
					}),
			},
		)
		expect(existsSync(join(repo, PROJECT_STATUS_PATH))).toBe(true)
		expect(notifications.some((item) => item.message.startsWith("HTML:"))).toBe(true)
		const runsDir = join(repo, "state", "runs")
		const runIds = readdirSync(runsDir)
		expect(runIds).toHaveLength(1)
		const files = readdirSync(join(runsDir, runIds[0] ?? "")).sort()
		expect(files).toEqual(["status.html", "status.json"])
	})
})
