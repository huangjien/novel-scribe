import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import * as yaml from "js-yaml"
import { afterEach, describe, expect, it } from "vitest"
import { buildQualityReport, QualityError, writeQualityReport } from "../packages/core/quality.ts"
import { readProjectStatus } from "../packages/core/status.ts"
import { approveChapter, WorkflowGateError } from "../packages/core/workflow/approve.ts"

const tempDirs: string[] = []
const cliPath = resolve(process.cwd(), "packages/cli/novel.ts")

function tempRepo(status = "edited"): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-gate-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	writeFileSync(
		join(dir, "chapters", "0001.md"),
		`---\nchapter: 1\nstatus: ${status}\n---\n\nprose\n`,
		"utf8",
	)
	return dir
}

function writePassReport(repo: string, verdict: "pass" | "revise" = "pass"): void {
	const report = buildQualityReport({
		chapter: "0001",
		producerModel: { provider: "deepseek", model: "deepseek-v4-pro" },
		qcModel: { provider: "openai", model: "gpt-4.1-mini" },
		axes: { plot: 90, character: 90, prose: 90, pacing: 90, continuity: 90 },
		now: new Date("2026-12-20T10:00:00Z"),
	})
	writeQualityReport(repo, { ...report, verdict })
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("chapter quality gate and approval", () => {
	it("approves an edited chapter only when a passing quality report exists", () => {
		const repo = tempRepo()
		writePassReport(repo)
		const result = approveChapter(repo, "0001")
		expect(result.status).toBe("approved")
		expect(result.report.verdict).toBe("pass")
		const chapter = readFileSync(join(repo, "chapters", "0001.md"), "utf8")
		expect(chapter).toContain('status: "approved"')
		expect(readProjectStatus(repo)?.chapters["0001"]?.status).toBe("approved")
	})

	it("blocks approval when the quality report is missing or not passing", () => {
		const repo = tempRepo()
		expect(() => approveChapter(repo, "0001")).toThrow(QualityError)
		writePassReport(repo, "revise")
		expect(() => approveChapter(repo, "0001")).toThrow(/requires pass/)
	})

	it("rejects an invalid workflow transition before approval", () => {
		const repo = tempRepo("drafted")
		writePassReport(repo)
		expect(() => approveChapter(repo, "0001")).toThrow(WorkflowGateError)
	})

	it("refuses same-model provenance even if the report says pass", () => {
		const repo = tempRepo()
		const report = buildQualityReport({
			chapter: "0001",
			producerModel: { provider: "mock", model: "a" },
			qcModel: { provider: "mock", model: "b" },
			axes: { plot: 90, character: 90, prose: 90, pacing: 90, continuity: 90 },
		})
		writeQualityReport(repo, report)
		writeFileSync(
			join(repo, "state", "quality", "chapter-0001.yaml"),
			yaml.dump({
				...report,
				qc_model: { provider: "mock", model: "a" },
			}),
			"utf8",
		)
		expect(() => approveChapter(repo, "0001")).toThrow(QualityError)
	})

	it("CLI approve enforces the gate and succeeds with a pass report", () => {
		const repo = tempRepo()
		writePassReport(repo)
		const out = execFileSync(
			process.execPath,
			["--experimental-strip-types", cliPath, "approve", "0001", "--repo", repo],
			{ encoding: "utf8" },
		)
		expect(out).toContain("approved chapter 0001")
	})

	it("CLI quality fails closed before model creation when producer and qc are identical", () => {
		const repo = tempRepo()
		const config = join(repo, "models.yaml")
		writeFileSync(
			config,
			yaml.dump({
				schema_version: 2,
				roles: {
					producer: [{ provider: "mock", model: "same" }],
					qc: [{ provider: "mock", model: "same" }],
				},
			}),
			"utf8",
		)
		const result = spawnSync(
			process.execPath,
			[
				"--experimental-strip-types",
				cliPath,
				"quality",
				"0001",
				"--repo",
				repo,
				"--config",
				config,
			],
			{ encoding: "utf8" },
		)
		expect(result.status).toBe(1)
		expect(result.stderr).toContain("different primary models")
	})
})
