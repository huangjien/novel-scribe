import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
	RenderError,
	renderStepHtml,
	type StepResult,
	writeStepOutput,
} from "../packages/core/render.ts"

const tempDirs: string[] = []

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-render-"))
	tempDirs.push(dir)
	return dir
}

function sampleResult(overrides: Partial<StepResult> = {}): StepResult {
	return {
		schema_version: 1,
		run_id: "run-1",
		step: "quality",
		project: "demo",
		status: "ok",
		summary: "Chapter 1 passed quality gate",
		inputs: { chapter: "0001" },
		artifacts: [{ path: "state/quality/chapter-0001.yaml", kind: "yaml" }],
		sections: [{ heading: "Score", body: "score: 81\nverdict: pass" }],
		quality: { score: 81, verdict: "pass" },
		warnings: [],
		next_actions: ["novel status rebuild"],
		...overrides,
	}
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("step HTML rendering", () => {
	it("renders escaped HTML with the built-in template", () => {
		const html = renderStepHtml(
			"quality",
			sampleResult({
				summary: "<script>alert(1)</script>",
				sections: [{ heading: "<b>Score</b>", body: "a < b & c" }],
			}),
		)
		expect(html).toContain("novel quality · run-1")
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
		expect(html).toContain("&lt;b&gt;Score&lt;/b&gt;")
		expect(html).not.toContain("<script>alert(1)</script>")
		expect(html).toContain("state/quality/chapter-0001.yaml")
	})

	it("has a built-in template for every declared step", () => {
		const steps = [
			"bible",
			"outline",
			"beats",
			"choices",
			"plan",
			"draft",
			"review",
			"continuity",
			"quality",
			"status",
			"error",
		]
		for (const step of steps) {
			const html = renderStepHtml(step, sampleResult({ step }))
			expect(html).toContain(`novel ${step} · run-1`)
			expect(html).toContain("Artifacts")
		}
	})

	it("uses a project template override", () => {
		const repo = tempRepo()
		mkdirSync(join(repo, "templates", "steps"), { recursive: true })
		writeFileSync(
			join(repo, "templates", "steps", "quality.html"),
			"<h1>custom {{summary}}</h1>",
			"utf8",
		)
		const html = renderStepHtml("quality", sampleResult(), { projectRepo: repo })
		expect(html).toContain("<h1>custom Chapter 1 passed quality gate</h1>")
	})

	it("rejects invalid step names and writes JSON + HTML outputs", async () => {
		const repo = tempRepo()
		expect(() => renderStepHtml("../escape", sampleResult())).toThrow(RenderError)
		let opened = ""
		const paths = await writeStepOutput(repo, sampleResult(), {
			openBrowser: (path) => {
				opened = path
			},
		})
		expect(existsSync(paths.json_path)).toBe(true)
		expect(existsSync(paths.html_path)).toBe(true)
		expect(opened).toBe(paths.html_path)
		expect(JSON.parse(readFileSync(paths.json_path, "utf8")).run_id).toBe("run-1")
		expect(readFileSync(paths.html_path, "utf8")).toContain("Chapter 1 passed quality gate")
	})

	it("reports browser open failures without losing outputs", async () => {
		const repo = tempRepo()
		const paths = await writeStepOutput(repo, sampleResult(), {
			openBrowser: () => {
				throw new Error("no browser")
			},
		})
		expect(paths.browser_error).toBe("no browser")
		expect(existsSync(paths.html_path)).toBe(true)
	})
})
