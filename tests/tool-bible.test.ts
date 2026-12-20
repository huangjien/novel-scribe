/**
 * Tests for the `delegate_to_bible` pi tool wrapper
 * (extensions/tools/bible.ts).
 *
 * The stage runner (`runNovelBible`) is mocked: gating and stage
 * behavior are covered by tests/bible.test.ts. These tests pin the
 * wrapper contract — registration, param forwarding, summary
 * formatting (en/zh), details passthrough, and error propagation.
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { type BibleRunResult, runNovelBible } from "../extensions/stages/bible.ts"
import { registerBibleTool } from "../extensions/tools/bible.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

vi.mock("../extensions/stages/bible.ts", () => ({ runNovelBible: vi.fn() }))

const runNovelBibleMock = vi.mocked(runNovelBible)

interface ToolResult {
	readonly content: readonly { readonly type: string; readonly text: string }[]
	readonly details: BibleRunResult
}

function makeRunResult(language: "en" | "zh", worldTruth: BibleRunResult["worldTruth"]) {
	return {
		novelRepo: tmpDir,
		language,
		stages: [
			{
				stage: "world" as const,
				status: "approved" as const,
				artifacts: [{ artifact: "world/world.md", outcome: "approved" as const }],
			},
			{
				stage: "characters" as const,
				status: "rolled-back" as const,
				artifacts: [{ artifact: "characters/hero/profile.yaml", outcome: "rolled-back" as const }],
			},
		],
		worldTruth,
	} satisfies BibleRunResult
}

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-bible-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	runNovelBibleMock.mockReset()
})

describe("delegate_to_bible tool wrapper", () => {
	it("registers name, metadata, and promptGuidelines mentioning delegate_to_bible", () => {
		const pi = makeFakePi()
		registerBibleTool(pi)
		expect(pi.has("delegate_to_bible")).toBe(true)
		const spec = pi.get("delegate_to_bible").spec as Record<string, unknown>
		expect(spec.name).toBe("delegate_to_bible")
		expect(spec.label).toBe("Story Bible")
		expect(typeof spec.description).toBe("string")
		expect((spec.description as string).length).toBeGreaterThan(0)
		expect(typeof spec.promptSnippet).toBe("string")
		expect((spec.promptSnippet as string).length).toBeGreaterThan(0)
		const guidelines = spec.promptGuidelines as readonly string[]
		expect(Array.isArray(guidelines)).toBe(true)
		expect(guidelines.length).toBeGreaterThan(0)
		for (const guideline of guidelines) {
			expect(guideline.includes("delegate_to_bible")).toBe(true)
		}
	})

	it("has Chinese guidelines that keep the tool name", () => {
		const zh = toolStrings("zh", "delegate_to_bible")
		expect(zh.promptGuidelines.length).toBeGreaterThan(0)
		for (const guideline of zh.promptGuidelines) {
			expect(guideline.includes("delegate_to_bible")).toBe(true)
		}
	})

	it("forwards stages/language/signal to the stage runner and returns an English summary", async () => {
		const result = makeRunResult("en", {
			artifact: "state/world-truth.yaml",
			outcome: "approved",
		})
		runNovelBibleMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerBibleTool(pi)
		const tool = pi.get("delegate_to_bible")
		const signal = new AbortController().signal
		const toolResult = (await tool.execute(
			"call-1",
			{ stages: ["world", "characters"], language: "en" },
			signal,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelBibleMock).toHaveBeenCalledWith(expect.anything(), {
			stages: ["world", "characters"],
			language: "en",
			signal,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				"Bible run complete (language=en).",
				"- world: approved (1 artifact(s))",
				"- characters: rolled-back (1 artifact(s))",
				"- world-truth: approved — state/world-truth.yaml",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("formats the Chinese summary and the missing world-truth line", async () => {
		const result = makeRunResult("zh", null)
		runNovelBibleMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerBibleTool(pi)
		const tool = pi.get("delegate_to_bible")
		const toolResult = (await tool.execute(
			"call-1",
			{ language: "zh" },
			undefined,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelBibleMock).toHaveBeenCalledWith(expect.anything(), {
			stages: undefined,
			language: "zh",
			signal: undefined,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				`圣经运行完成（语言：zh）。`,
				"- world: approved (1 artifact(s))",
				"- characters: rolled-back (1 artifact(s))",
				"- world-truth: (not generated)",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("propagates stage-runner errors (gating itself is covered by tests/bible.test.ts)", async () => {
		runNovelBibleMock.mockRejectedValueOnce(new Error("story/premise.md is missing or empty"))
		const pi = makeFakePi()
		registerBibleTool(pi)
		const tool = pi.get("delegate_to_bible")
		await expect(
			tool.execute(
				"call-1",
				{ stages: ["world"], language: "en" },
				undefined,
				undefined,
				makeFakeCtx({ cwd: tmpDir }),
			),
		).rejects.toThrow(/premise/)
	})
})
