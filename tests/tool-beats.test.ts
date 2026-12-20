/**
 * Tests for the `delegate_to_beats` pi tool wrapper
 * (extensions/tools/beats.ts).
 *
 * The stage runner (`runNovelBeats`) is mocked: gating and stage
 * behavior are covered by tests/beats.test.ts. These tests pin the
 * wrapper contract — registration, param forwarding, summary
 * formatting (en/zh), details passthrough, and error propagation.
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { type BeatsRunResult, runNovelBeats } from "../extensions/stages/beats.ts"
import { registerBeatsTool } from "../extensions/tools/beats.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

vi.mock("../extensions/stages/beats.ts", () => ({ runNovelBeats: vi.fn() }))

const runNovelBeatsMock = vi.mocked(runNovelBeats)

interface ToolResult {
	readonly content: readonly { readonly type: string; readonly text: string }[]
	readonly details: BeatsRunResult
}

function makeRunResult(language: "en" | "zh", status: BeatsRunResult["status"]) {
	return {
		novelRepo: tmpDir,
		language,
		status,
		artifacts: [{ artifact: "story/beats/chapter-0003.md", outcome: status }],
	} satisfies BeatsRunResult
}

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-beats-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	runNovelBeatsMock.mockReset()
})

describe("delegate_to_beats tool wrapper", () => {
	it("registers name, metadata, and promptGuidelines mentioning delegate_to_beats", () => {
		const pi = makeFakePi()
		registerBeatsTool(pi)
		expect(pi.has("delegate_to_beats")).toBe(true)
		const spec = pi.get("delegate_to_beats").spec as Record<string, unknown>
		expect(spec.name).toBe("delegate_to_beats")
		expect(spec.label).toBe("Beats")
		expect(typeof spec.description).toBe("string")
		expect((spec.description as string).length).toBeGreaterThan(0)
		expect(typeof spec.promptSnippet).toBe("string")
		expect((spec.promptSnippet as string).length).toBeGreaterThan(0)
		const guidelines = spec.promptGuidelines as readonly string[]
		expect(Array.isArray(guidelines)).toBe(true)
		expect(guidelines.length).toBeGreaterThan(0)
		for (const guideline of guidelines) {
			expect(guideline.includes("delegate_to_beats")).toBe(true)
		}
	})

	it("has Chinese guidelines that keep the tool name", () => {
		const zh = toolStrings("zh", "delegate_to_beats")
		expect(zh.promptGuidelines.length).toBeGreaterThan(0)
		for (const guideline of zh.promptGuidelines) {
			expect(guideline.includes("delegate_to_beats")).toBe(true)
		}
	})

	it("forwards chapter/chapters/language/signal to the stage runner and returns an English summary", async () => {
		const result = makeRunResult("en", "approved")
		runNovelBeatsMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerBeatsTool(pi)
		const tool = pi.get("delegate_to_beats")
		const signal = new AbortController().signal
		const toolResult = (await tool.execute(
			"call-1",
			{ chapter: 3, chapters: 5, language: "en" },
			signal,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelBeatsMock).toHaveBeenCalledWith(expect.anything(), {
			chapter: 3,
			chapters: 5,
			language: "en",
			signal,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				"Beats run complete (language=en, status=approved).",
				"- approved: story/beats/chapter-0003.md",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("formats the Chinese summary with a rolled-back status", async () => {
		const result = makeRunResult("zh", "rolled-back")
		runNovelBeatsMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerBeatsTool(pi)
		const tool = pi.get("delegate_to_beats")
		const toolResult = (await tool.execute(
			"call-1",
			{ language: "zh" },
			undefined,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelBeatsMock).toHaveBeenCalledWith(expect.anything(), {
			chapter: undefined,
			chapters: undefined,
			language: "zh",
			signal: undefined,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				`拍表运行完成（语言：zh，状态：rolled-back）。`,
				"- rolled-back: story/beats/chapter-0003.md",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("propagates stage-runner errors (gating itself is covered by tests/beats.test.ts)", async () => {
		runNovelBeatsMock.mockRejectedValueOnce(new Error("story/outline.md missing"))
		const pi = makeFakePi()
		registerBeatsTool(pi)
		const tool = pi.get("delegate_to_beats")
		await expect(
			tool.execute(
				"call-1",
				{ chapter: 1, language: "en" },
				undefined,
				undefined,
				makeFakeCtx({ cwd: tmpDir }),
			),
		).rejects.toThrow(/story\/outline\.md missing/)
	})
})
