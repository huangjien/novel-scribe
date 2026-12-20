/**
 * Tests for the `delegate_to_outline` pi tool wrapper
 * (extensions/tools/outline.ts).
 *
 * The stage runner (`runNovelOutline`) is mocked: gating and stage
 * behavior are covered by tests/outline.test.ts. These tests pin the
 * wrapper contract — registration, param forwarding, summary
 * formatting (en/zh), details passthrough, and error propagation.
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { type OutlineRunResult, runNovelOutline } from "../extensions/stages/outline.ts"
import { registerOutlineTool } from "../extensions/tools/outline.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

vi.mock("../extensions/stages/outline.ts", () => ({ runNovelOutline: vi.fn() }))

const runNovelOutlineMock = vi.mocked(runNovelOutline)

interface ToolResult {
	readonly content: readonly { readonly type: string; readonly text: string }[]
	readonly details: OutlineRunResult
}

function makeRunResult(
	language: "en" | "zh",
	structure: OutlineRunResult["structure"],
	warnings: readonly string[],
) {
	return {
		novelRepo: tmpDir,
		language,
		status: "approved" as const,
		artifacts: [
			{ artifact: "story/outline.md", outcome: "approved" as const },
			{ artifact: "story/story-lines.yaml", outcome: "approved" as const },
		],
		structure,
		warnings,
	} satisfies OutlineRunResult
}

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-outline-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	runNovelOutlineMock.mockReset()
})

describe("delegate_to_outline tool wrapper", () => {
	it("registers name, metadata, and promptGuidelines mentioning delegate_to_outline", () => {
		const pi = makeFakePi()
		registerOutlineTool(pi)
		expect(pi.has("delegate_to_outline")).toBe(true)
		const spec = pi.get("delegate_to_outline").spec as Record<string, unknown>
		expect(spec.name).toBe("delegate_to_outline")
		expect(spec.label).toBe("Outline")
		expect(typeof spec.description).toBe("string")
		expect((spec.description as string).length).toBeGreaterThan(0)
		expect(typeof spec.promptSnippet).toBe("string")
		expect((spec.promptSnippet as string).length).toBeGreaterThan(0)
		const guidelines = spec.promptGuidelines as readonly string[]
		expect(Array.isArray(guidelines)).toBe(true)
		expect(guidelines.length).toBeGreaterThan(0)
		for (const guideline of guidelines) {
			expect(guideline.includes("delegate_to_outline")).toBe(true)
		}
	})

	it("has Chinese guidelines that keep the tool name", () => {
		const zh = toolStrings("zh", "delegate_to_outline")
		expect(zh.promptGuidelines.length).toBeGreaterThan(0)
		for (const guideline of zh.promptGuidelines) {
			expect(guideline.includes("delegate_to_outline")).toBe(true)
		}
	})

	it("forwards structure/premise/language/signal to the stage runner and returns an English summary", async () => {
		const result = makeRunResult(
			"en",
			{ id: "three-act", title: "Three-Act Structure", language: "en" },
			[],
		)
		runNovelOutlineMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerOutlineTool(pi)
		const tool = pi.get("delegate_to_outline")
		const signal = new AbortController().signal
		const toolResult = (await tool.execute(
			"call-1",
			{ structure: "three-act", premise: "A fresh premise.", language: "en" },
			signal,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelOutlineMock).toHaveBeenCalledWith(expect.anything(), {
			structure: "three-act",
			premise: "A fresh premise.",
			language: "en",
			signal,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				"Outline run complete (language=en, status=approved).",
				"- structure: three-act — Three-Act Structure (en)",
				"- approved: story/outline.md",
				"- approved: story/story-lines.yaml",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("formats the Chinese summary with a missing structure and warning lines", async () => {
		const result = makeRunResult("zh", null, ["story-lines structure table is empty"])
		runNovelOutlineMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerOutlineTool(pi)
		const tool = pi.get("delegate_to_outline")
		const toolResult = (await tool.execute(
			"call-1",
			{ language: "zh" },
			undefined,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelOutlineMock).toHaveBeenCalledWith(expect.anything(), {
			structure: undefined,
			premise: undefined,
			language: "zh",
			signal: undefined,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				`大纲运行完成（语言：zh，状态：approved）。`,
				"- structure: (none)",
				"- approved: story/outline.md",
				"- approved: story/story-lines.yaml",
				"- warning: story-lines structure table is empty",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("propagates stage-runner errors (gating itself is covered by tests/outline.test.ts)", async () => {
		runNovelOutlineMock.mockRejectedValueOnce(new Error("story/premise.md is missing or empty"))
		const pi = makeFakePi()
		registerOutlineTool(pi)
		const tool = pi.get("delegate_to_outline")
		await expect(
			tool.execute(
				"call-1",
				{ language: "en", premise: "A fresh premise." },
				undefined,
				undefined,
				makeFakeCtx({ cwd: tmpDir }),
			),
		).rejects.toThrow(/premise/)
	})
})
