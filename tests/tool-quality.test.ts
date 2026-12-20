import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerQualityTool } from "../extensions/tools/quality.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

const VALID_QUALITY_YAML = `
axes:
  plot: 82
  character: 78
  prose: 85
  pacing: 74
  continuity: 90
issues: []
evidence:
  - "solid chapter"
`

let tmpDir = ""

beforeEach(() => {
	tmpDir = mkdtempSync(join(tmpdir(), "quality-tool-"))
	mkdirSync(join(tmpDir, "chapters"), { recursive: true })
	mkdirSync(join(tmpDir, ".novel"), { recursive: true })
	writeFileSync(join(tmpDir, "chapters", "0001.md"), "---\nstatus: drafted\n---\n\nBody.\n", "utf8")
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	vi.restoreAllMocks()
})

function writeModels(producerModels: string[], qcModels: string[]): void {
	writeFileSync(
		join(tmpDir, ".novel", "models.yaml"),
		yaml.dump({
			schema_version: 2,
			roles: {
				producer: producerModels.map((model) => ({ provider: "mock", model })),
				qc: qcModels.map((model) => ({ provider: "mock", model })),
			},
		}),
		"utf8",
	)
}

describe("delegate_to_quality tool", () => {
	it("registers delegate_to_quality", () => {
		const pi = makeFakePi()
		registerQualityTool(pi)
		expect(pi.has("delegate_to_quality")).toBe(true)
	})

	it("scores a chapter with a distinct QC model and writes report plus HTML", async () => {
		writeModels(["producer"], ["qc"])
		const pi = makeFakePi()
		registerQualityTool(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: `\`\`\`yaml\n${VALID_QUALITY_YAML}\n\`\`\`` }],
		})
		const find = vi.fn((provider: string, model: string) => ({ provider, id: model }))
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "producer" },
			modelRegistry: { complete, find },
		})
		const result = (await pi
			.get("delegate_to_quality")
			.execute("q", { chapter_id: "0001" }, undefined, undefined, ctx)) as {
			content: Array<{ text: string }>
			details: { report: { score: number; verdict: string }; htmlPath: string }
		}
		expect(complete).toHaveBeenCalledTimes(1)
		expect(find).toHaveBeenCalledWith("mock", "qc")
		expect(result.details.report.verdict).toBe("pass")
		expect(result.details.report.score).toBe(81.35)
		expect(existsSync(join(tmpDir, "state", "quality", "chapter-0001.yaml"))).toBe(true)
		expect(existsSync(result.details.htmlPath)).toBe(true)
		const status = yaml.load(
			readFileSync(join(tmpDir, "state", "project-status.yaml"), "utf8"),
		) as {
			chapters: Record<string, { quality: { score: number } }>
		}
		expect(status.chapters["0001"]?.quality.score).toBe(81.35)
	})

	it("fails closed without calling the model when producer and QC are the same", async () => {
		writeModels(["same"], ["same"])
		const pi = makeFakePi()
		registerQualityTool(pi)
		const complete = vi.fn()
		const find = vi.fn()
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "producer" },
			modelRegistry: { complete, find },
		})
		await expect(
			pi.get("delegate_to_quality").execute("q", { chapter_id: "0001" }, undefined, undefined, ctx),
		).rejects.toThrow(/different (primary )?models|QC_SAME_MODEL/)
		expect(complete).not.toHaveBeenCalled()
		expect(find).not.toHaveBeenCalled()
	})

	it("fails over to the next qc candidate when the primary model is missing", async () => {
		writeModels(["producer"], ["qc-missing", "qc"])
		const pi = makeFakePi()
		registerQualityTool(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: `\`\`\`yaml\n${VALID_QUALITY_YAML}\n\`\`\`` }],
		})
		const find = vi.fn((provider: string, model: string) =>
			model === "qc-missing" ? undefined : { provider, id: model },
		)
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "producer" },
			modelRegistry: { complete, find },
		})
		const result = (await pi
			.get("delegate_to_quality")
			.execute("q", { chapter_id: "0001" }, undefined, undefined, ctx)) as {
			details: { report: { qc_model: { provider: string; model: string } } }
		}
		expect(find).toHaveBeenCalledWith("mock", "qc-missing")
		expect(complete).toHaveBeenCalledTimes(1)
		expect(result.details.report.qc_model).toEqual({ provider: "mock", model: "qc" })
	})
})
