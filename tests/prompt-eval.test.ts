import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
	buildEnvelope,
	runJudgeEval,
	runStructuralEval,
	validateJudgeResponse,
} from "../scripts/prompt-eval.ts"

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const EVALS_ROOT = join(REPO_ROOT, "evals")
const PROMPTS_ROOT = join(REPO_ROOT, "prompts")

describe("prompt eval — structural layer", () => {
	it("passes against the current repo snapshots", () => {
		const result = runStructuralEval()
		expect(result.failures).toEqual([])
		expect(result.ok).toBe(true)
		expect(result.cases.length).toBeGreaterThanOrEqual(5)
		for (const row of result.cases) {
			expect(row.structural).toBe("pass")
			expect(row.prompt_hash).toMatch(/^sha256:[0-9a-f]{64}$/)
		}
	})

	it("fails when a prompt body is altered", () => {
		const temp = mkdtempSync(join(tmpdir(), "prompt-eval-"))
		try {
			const promptsCopy = join(temp, "prompts")
			const evalsCopy = join(temp, "evals")
			cpSync(PROMPTS_ROOT, promptsCopy, { recursive: true })
			cpSync(EVALS_ROOT, evalsCopy, { recursive: true })
			const writerPrompt = join(promptsCopy, "writer.md")
			writeFileSync(writerPrompt, `${readFileSync(writerPrompt, "utf8")}\nChanged body.\n`)

			const drifted = runStructuralEval(evalsCopy, promptsCopy)
			expect(drifted.ok).toBe(false)
			expect(
				drifted.failures.some(
					(failure) =>
						failure.case === "writer/opening-draft" && failure.message.includes("content_sha256"),
				),
			).toBe(true)

			const rewritten = runStructuralEval(evalsCopy, promptsCopy, { writeSnapshots: true })
			expect(rewritten.ok).toBe(true)
			const afterRewrite = runStructuralEval(evalsCopy, promptsCopy)
			expect(afterRewrite.ok).toBe(true)
		} finally {
			rmSync(temp, { recursive: true, force: true })
		}
	})

	it("builds a deterministic envelope with sections and input hash", () => {
		const envelope = buildEnvelope(
			"prompts/test.md",
			"# Title\n\n## Identity\nalpha\n## Rules\nbeta\n",
			"input",
		)
		expect(envelope.path).toBe("prompts/test.md")
		expect(envelope.bytes).toBe(
			Buffer.byteLength("# Title\n\n## Identity\nalpha\n## Rules\nbeta\n", "utf8"),
		)
		expect(envelope.content_sha256).toMatch(/^sha256:[0-9a-f]{64}$/)
		expect(envelope.sections).toEqual(["## Identity", "## Rules"])
		expect(envelope.input_sha256).toBe(buildEnvelope("other", "x", "input").input_sha256)
	})
})

describe("prompt eval — judge layer", () => {
	it("rejects missing or identical judge and generator providers", async () => {
		const callJudge = () => JSON.stringify({})
		await expect(
			runJudgeEval({ judgeProvider: "", generatorProvider: "mock", callJudge }),
		).rejects.toThrow(/requires --judge/)
		await expect(
			runJudgeEval({ judgeProvider: "mock", generatorProvider: undefined, callJudge }),
		).rejects.toThrow(/requires --generator/)
		await expect(
			runJudgeEval({ judgeProvider: "mock", generatorProvider: "MOCK", callJudge }),
		).rejects.toThrow(/must differ/)
	})

	it("throws on non-JSON, non-object, or missing-axis judge responses", async () => {
		expect(() => validateJudgeResponse("not json", ["voice"])).toThrow(/not valid JSON/)
		expect(() => validateJudgeResponse("[1, 2]", ["voice"])).toThrow(/JSON object/)
		expect(() => validateJudgeResponse("null", ["voice"])).toThrow(/JSON object/)
		expect(() => validateJudgeResponse('{"voice": "8"}', ["voice"])).toThrow(/not a finite number/)
		expect(() => validateJudgeResponse('{"voice": 8}', ["voice", "plan"])).toThrow(
			/missing expected axis "plan"/,
		)
		await expect(
			runJudgeEval({
				judgeProvider: "mock-alt",
				generatorProvider: "mock",
				callJudge: () => "not json",
			}),
		).rejects.toThrow(/not valid JSON/)
		await expect(
			runJudgeEval({
				judgeProvider: "mock-alt",
				generatorProvider: "mock",
				callJudge: () => JSON.stringify({}),
			}),
		).rejects.toThrow(/missing expected axis/)
	})

	it("returns pass with scores for a valid judge response", async () => {
		expect(
			validateJudgeResponse('{"voice-consistency": 8, "plan-fidelity": 7}', [
				"voice-consistency",
				"plan-fidelity",
			]),
		).toEqual({
			pass: true,
			scores: { "voice-consistency": 8, "plan-fidelity": 7 },
		})

		const requests: string[] = []
		const result = await runJudgeEval({
			judgeProvider: "mock-alt",
			generatorProvider: "mock",
			callJudge: (request) => {
				requests.push(`${request.judgeProvider}->${request.generatorProvider}`)
				return JSON.stringify(
					Object.fromEntries(request.expects.map((axis) => [axis, 8])) as Record<string, number>,
				)
			},
		})
		expect(result.ok).toBe(true)
		expect(result.results.length).toBeGreaterThanOrEqual(5)
		expect(requests.every((pair) => pair === "mock-alt->mock")).toBe(true)
		for (const row of result.results) {
			expect(row.pass).toBe(true)
			expect(Object.values(row.scores).every((score) => score === 8)).toBe(true)
			expect(Object.keys(row.scores).length).toBeGreaterThan(0)
		}
	})
})
