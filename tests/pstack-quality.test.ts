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
	resolveRoleChains,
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
				producer: [{ provider: "OpenAI", model: "gpt-4.1" }],
				qc: [{ provider: "openai", model: "GPT-4.1" }],
			},
		})
		expect(() => resolveRoleChains(config)).toThrow(QualityError)
		try {
			resolveRoleChains(config)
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
					producer: [{ provider: "deepseek", model: "deepseek-chat" }],
					qc: [{ provider: "openai", model: "gpt-4.1-mini" }],
				},
			}),
			"utf8",
		)
		const config = loadModelConfig(path)
		const chains = resolveRoleChains(config)
		expect(chains.producer.primary).toEqual({ provider: "deepseek", model: "deepseek-chat" })
		expect(chains.qc.primary).toEqual({ provider: "openai", model: "gpt-4.1-mini" })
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
				producer: [{ provider: "deepseek", model: "deepseek-chat" }],
				qc: [{ provider: "openai", model: "gpt-4.1-mini" }],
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
				producer: [{ provider: "mock", model: "same" }],
				qc: [{ provider: "mock", model: "same" }],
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

	it("fails over to the next qc candidate when the primary call errors", async () => {
		const repo = tempRepo()
		mkdirSync(join(repo, "chapters"), { recursive: true })
		writeFileSync(join(repo, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\ntext\n", "utf8")
		const config = parseModelConfig({
			roles: {
				producer: [{ provider: "deepseek", model: "deepseek-chat" }],
				qc: [
					{ provider: "openai", model: "gpt-4.1-mini" },
					{ provider: "zai", model: "glm-5.3-flash" },
				],
			},
		})
		const attempted: string[] = []
		const result = await evaluateChapterQuality({
			repo,
			chapter: "0001",
			config,
			callQc: async (request) => {
				attempted.push(`${request.qcModel.provider}/${request.qcModel.model}`)
				if (attempted.length === 1) throw new Error("401 invalid api key")
				expect(request.producerModel.model).toBe("deepseek-chat")
				return { axes: AXES, promptHash: "sha256:test" }
			},
			now: new Date("2026-12-20T10:00:00Z"),
		})
		expect(attempted).toEqual(["openai/gpt-4.1-mini", "zai/glm-5.3-flash"])
		expect(result.report.qc_model).toEqual({ provider: "zai", model: "glm-5.3-flash" })
		expect(result.report.producer_model).toEqual({ provider: "deepseek", model: "deepseek-chat" })
	})

	it("throws MODEL_CHAIN_EXHAUSTED when every qc candidate fails", async () => {
		const repo = tempRepo()
		mkdirSync(join(repo, "chapters"), { recursive: true })
		writeFileSync(join(repo, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\ntext\n", "utf8")
		const config = parseModelConfig({
			roles: {
				producer: [{ provider: "deepseek", model: "deepseek-chat" }],
				qc: [
					{ provider: "openai", model: "gpt-4.1-mini" },
					{ provider: "zai", model: "glm-5.3-flash" },
				],
			},
		})
		let attempts = 0
		try {
			await evaluateChapterQuality({
				repo,
				chapter: "0001",
				config,
				callQc: async () => {
					attempts += 1
					throw new Error("402 insufficient balance")
				},
			})
			expect.unreachable("quality must fail when the chain is exhausted")
		} catch (error) {
			expect(error).toBeInstanceOf(QualityError)
			expect((error as QualityError).code).toBe("MODEL_CHAIN_EXHAUSTED")
			expect((error as QualityError).message).toContain("openai/gpt-4.1-mini → zai/glm-5.3-flash")
			expect((error as QualityError).message).toContain("insufficient balance")
		}
		expect(attempts).toBe(2)
	})

	it("strips qc fallbacks that overlap the producer chain", () => {
		const config = parseModelConfig({
			roles: {
				producer: [
					{ provider: "deepseek", model: "deepseek-chat" },
					{ provider: "minimax", model: "MiniMax-M3.1-Flash" },
				],
				qc: [
					{ provider: "zai", model: "glm-5.3-flash" },
					{ provider: "minimax", model: "MiniMax-M3.1-Flash" },
				],
			},
		})
		const chains = resolveRoleChains(config)
		expect(chains.qc.primary).toEqual({ provider: "zai", model: "glm-5.3-flash" })
		expect(chains.qc.fallbacks).toEqual([])
	})

	it("rejects a qc primary that appears anywhere in the producer chain", () => {
		const config = parseModelConfig({
			roles: {
				producer: [
					{ provider: "mock", model: "p" },
					{ provider: "mock", model: "x" },
				],
				qc: [
					{ provider: "mock", model: "x" },
					{ provider: "mock", model: "q" },
				],
			},
		})
		try {
			resolveRoleChains(config)
			expect.unreachable("overlapping qc primary must fail closed")
		} catch (error) {
			expect(error).toBeInstanceOf(QualityError)
			expect((error as QualityError).code).toBe("QC_SAME_MODEL")
		}
	})

	it("dedupes repeated candidates inside one chain", () => {
		const config = parseModelConfig({
			roles: {
				producer: [
					{ provider: "deepseek", model: "deepseek-chat" },
					{ provider: "DeepSeek", model: "deepseek-chat" },
				],
				qc: [{ provider: "openai", model: "gpt-4.1-mini" }],
			},
		})
		const chain = resolveRoleChains(config).producer
		expect(chain.primary).toEqual({ provider: "deepseek", model: "deepseek-chat" })
		expect(chain.fallbacks).toEqual([])
	})

	it("rejects a role that is not a non-empty list", () => {
		expect(() =>
			parseModelConfig({
				roles: {
					producer: { provider: "deepseek", model: "deepseek-chat" },
					qc: [{ provider: "openai", model: "gpt-4.1-mini" }],
				},
			}),
		).toThrow(QualityError)
		expect(() =>
			parseModelConfig({
				roles: {
					producer: [{ provider: "deepseek", model: "deepseek-chat" }],
					qc: [],
				},
			}),
		).toThrow(QualityError)
	})

	it("parses retry_wait_seconds with a default of 0", () => {
		const roles = {
			producer: [{ provider: "deepseek", model: "deepseek-chat" }],
			qc: [{ provider: "openai", model: "gpt-4.1-mini" }],
		}
		expect(parseModelConfig({ retry_wait_seconds: 30, roles }).retry_wait_seconds).toBe(30)
		expect(parseModelConfig({ roles }).retry_wait_seconds).toBe(0)
		expect(() => parseModelConfig({ retry_wait_seconds: -1, roles })).toThrow(QualityError)
		expect(() => parseModelConfig({ retry_wait_seconds: "10", roles })).toThrow(QualityError)
	})
})
