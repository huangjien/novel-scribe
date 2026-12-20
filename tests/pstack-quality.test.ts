import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { afterEach, describe, expect, it } from "vitest"
import {
	buildQualityReport,
	DEFAULT_QUALITY_WEIGHTS,
	loadModelConfig,
	parseModelConfig,
	QualityError,
	qualityReportPath,
	resolveRolePair,
	scoreQuality,
	writeQualityReport,
} from "../packages/core/quality.ts"
import { evaluateChapterQuality } from "../packages/core/quality-runner.ts"
import { readProjectStatus } from "../packages/core/status.ts"

const tempDirs: string[] = []

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-quality-"))
	tempDirs.push(dir)
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

const AXES = { plot: 82, character: 78, prose: 85, pacing: 74, continuity: 90 }

describe("quality model isolation and scoring", () => {
	it("rejects producer and qc resolving to the same model", () => {
		const config = parseModelConfig({
			roles: {
				producer: { provider: "OpenAI", model: "gpt-4.1" },
				qc: { provider: "openai", model: "GPT-4.1" },
			},
		})
		expect(() => resolveRolePair(config)).toThrow(QualityError)
		try {
			resolveRolePair(config)
		} catch (error) {
			expect(error).toBeInstanceOf(QualityError)
			expect((error as QualityError).code).toBe("QC_SAME_MODEL")
		}
	})

	it("accepts distinct producer and qc roles and loads config from disk", () => {
		const repo = tempRepo()
		const path = join(repo, "models.yaml")
		writeFileSync(
			path,
			yaml.dump({
				schema_version: 1,
				roles: {
					producer: { provider: "deepseek", model: "deepseek-chat" },
					qc: { provider: "openai", model: "gpt-4.1-mini" },
				},
			}),
			"utf8",
		)
		const config = loadModelConfig(path)
		const pair = resolveRolePair(config)
		expect(pair.producer).toEqual({ provider: "deepseek", model: "deepseek-chat" })
		expect(pair.qc).toEqual({ provider: "openai", model: "gpt-4.1-mini" })
	})

	it("computes deterministic weighted scores and verdicts", () => {
		expect(scoreQuality(AXES)).toEqual({ score: 81.35, verdict: "pass" })
		expect(scoreQuality({ ...AXES, pacing: 40 })).toEqual({ score: 76.25, verdict: "revise" })
		expect(
			scoreQuality({ plot: 30, character: 30, prose: 30, pacing: 30, continuity: 30 }),
		).toEqual({ score: 30, verdict: "reject" })
		expect(() => scoreQuality({ ...AXES, plot: 101 })).toThrow(QualityError)
	})

	it("builds and writes a quality report with model provenance", () => {
		const repo = tempRepo()
		const report = buildQualityReport({
			chapter: "0001",
			producerModel: { provider: "deepseek", model: "deepseek-chat" },
			qcModel: { provider: "openai", model: "gpt-4.1-mini" },
			axes: AXES,
			promptHash: "sha256:abc",
			now: new Date("2026-12-20T10:00:00Z"),
		})
		expect(report.weights).toEqual(DEFAULT_QUALITY_WEIGHTS)
		expect(report.score).toBe(81.35)
		expect(report.verdict).toBe("pass")
		const path = writeQualityReport(repo, report)
		expect(path).toBe(qualityReportPath(repo, "0001"))
		const onDisk = yaml.load(readFileSync(path, "utf8")) as Record<string, unknown>
		expect(onDisk.score).toBe(81.35)
		expect(onDisk.verdict).toBe("pass")
	})

	it("refuses to build a report when producer and qc are the same model", () => {
		expect(() =>
			buildQualityReport({
				chapter: "0001",
				producerModel: { provider: "mock", model: "same" },
				qcModel: { provider: "mock", model: "same" },
				axes: AXES,
			}),
		).toThrow(QualityError)
	})

	it("runs the QC boundary with a distinct model and updates project status", async () => {
		const repo = tempRepo()
		mkdirSync(join(repo, "chapters"), { recursive: true })
		writeFileSync(join(repo, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\ntext\n", "utf8")
		const config = parseModelConfig({
			roles: {
				producer: { provider: "deepseek", model: "deepseek-chat" },
				qc: { provider: "openai", model: "gpt-4.1-mini" },
			},
		})
		let calls = 0
		const result = await evaluateChapterQuality({
			repo,
			chapter: "0001",
			config,
			callQc: async (request) => {
				calls += 1
				expect(request.role).toBe("qc")
				expect(request.qcModel.model).toBe("gpt-4.1-mini")
				return { axes: AXES, promptHash: "sha256:test" }
			},
			now: new Date("2026-12-20T10:00:00Z"),
		})
		expect(calls).toBe(1)
		expect(result.report.verdict).toBe("pass")
		expect(readProjectStatus(repo)?.chapters["0001"]?.quality?.score).toBe(81.35)
	})

	it("does not call QC when producer and qc resolve to the same model", async () => {
		const repo = tempRepo()
		mkdirSync(join(repo, "chapters"), { recursive: true })
		writeFileSync(join(repo, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\ntext\n", "utf8")
		const config = parseModelConfig({
			roles: {
				producer: { provider: "mock", model: "same" },
				qc: { provider: "mock", model: "same" },
			},
		})
		let called = false
		await expect(
			evaluateChapterQuality({
				repo,
				chapter: "0001",
				config,
				callQc: async () => {
					called = true
					return { axes: AXES }
				},
			}),
		).rejects.toThrow(QualityError)
		expect(called).toBe(false)
	})
})
