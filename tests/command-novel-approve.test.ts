import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handleNovelApprove, parseApproveArgs } from "../extensions/commands/novel-approve.ts"
import { buildQualityReport, writeQualityReport } from "../packages/core/quality.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = mkdtempSync(join(tmpdir(), "novel-approve-"))
	mkdirSync(join(tmpDir, "chapters"), { recursive: true })
	writeFileSync(
		join(tmpDir, "chapters", "0001.md"),
		"---\nchapter: 1\nstatus: edited\n---\n\nprose\n",
		"utf8",
	)
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
})

function makeCtx(): ExtensionCommandContext & {
	notifications: { message: string; kind: string }[]
} {
	const notifications: { message: string; kind: string }[] = []
	const ctx = {
		cwd: tmpDir,
		ui: { notify: (message: string, kind = "info") => notifications.push({ message, kind }) },
		notifications,
	}
	return ctx as unknown as ExtensionCommandContext & {
		notifications: { message: string; kind: string }[]
	}
}

function writePassReport(): void {
	const report = buildQualityReport({
		chapter: "0001",
		producerModel: { provider: "deepseek", model: "deepseek-v4-pro" },
		qcModel: { provider: "openai", model: "gpt-4.1-mini" },
		axes: { plot: 90, character: 90, prose: 90, pacing: 90, continuity: 90 },
	})
	writeQualityReport(tmpDir, report)
}

describe("/novel approve command", () => {
	it("parses chapter and language flags", () => {
		expect(parseApproveArgs("0001 --lang=zh")).toEqual({ chapter: "0001", language: "zh" })
		expect(parseApproveArgs("chapters/0002.md")).toEqual({ chapter: "chapters/0002.md" })
	})

	it("approves a chapter after a passing quality report", async () => {
		writePassReport()
		const ctx = makeCtx()
		await handleNovelApprove(ctx, { chapter: "0001", language: "en" })
		expect(ctx.notifications.some((n) => n.kind === "info" && n.message.includes("approved"))).toBe(
			true,
		)
		expect(readFileSync(join(tmpDir, "chapters", "0001.md"), "utf8")).toContain(
			'status: "approved"',
		)
	})

	it("reports an error and leaves status unchanged when quality gate blocks", async () => {
		const ctx = makeCtx()
		await handleNovelApprove(ctx, { chapter: "0001", language: "en" })
		expect(ctx.notifications.some((n) => n.kind === "error")).toBe(true)
		expect(readFileSync(join(tmpDir, "chapters", "0001.md"), "utf8")).toContain("status: edited")
	})

	it("reports usage when chapter is missing", async () => {
		const ctx = makeCtx()
		await handleNovelApprove(ctx, { language: "en" })
		expect(ctx.notifications.some((n) => n.kind === "error")).toBe(true)
	})
})
