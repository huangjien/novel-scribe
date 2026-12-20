/**
 * Tests for the `delegate_to_choices` pi tool wrapper
 * (extensions/tools/choices.ts).
 *
 * The stage runner (`runNovelChoices`) is mocked: gating and stage
 * behavior are covered by tests/choices.test.ts. These tests pin the
 * wrapper contract — registration, param forwarding, summary
 * formatting (en/zh), details passthrough, and error propagation.
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { countCjk } from "../extensions/i18n/language.ts"
import { type ChoicesRunResult, runNovelChoices } from "../extensions/stages/choices.ts"
import { registerChoicesTool } from "../extensions/tools/choices.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

vi.mock("../extensions/stages/choices.ts", () => ({ runNovelChoices: vi.fn() }))

const runNovelChoicesMock = vi.mocked(runNovelChoices)

interface ToolResult {
	readonly content: readonly { readonly type: string; readonly text: string }[]
	readonly details: ChoicesRunResult
}

function makeRunResult(language: "en" | "zh", warnings: readonly string[]) {
	return {
		novelRepo: tmpDir,
		language,
		status: "approved" as const,
		artifacts: [
			{ artifact: "story/choices/tropes.yaml", outcome: "approved" as const },
			{ artifact: "story/choices/plot.yaml", outcome: "rolled-back" as const },
		],
		warnings,
	} satisfies ChoicesRunResult
}

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-choices-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	runNovelChoicesMock.mockReset()
})

describe("delegate_to_choices tool wrapper", () => {
	it("registers name, metadata, and promptGuidelines mentioning delegate_to_choices", () => {
		const pi = makeFakePi()
		registerChoicesTool(pi)
		expect(pi.has("delegate_to_choices")).toBe(true)
		const spec = pi.get("delegate_to_choices").spec as Record<string, unknown>
		expect(spec.name).toBe("delegate_to_choices")
		expect(spec.label).toBe("Choices")
		expect(typeof spec.description).toBe("string")
		expect((spec.description as string).length).toBeGreaterThan(0)
		expect(typeof spec.promptSnippet).toBe("string")
		expect((spec.promptSnippet as string).length).toBeGreaterThan(0)
		const guidelines = spec.promptGuidelines as readonly string[]
		expect(Array.isArray(guidelines)).toBe(true)
		expect(guidelines.length).toBeGreaterThan(0)
		for (const guideline of guidelines) {
			expect(guideline.includes("delegate_to_choices")).toBe(true)
		}
	})

	it("has Chinese strings and guidelines that keep the tool name", () => {
		const zh = toolStrings("zh", "delegate_to_choices")
		expect(countCjk(zh.label)).toBeGreaterThan(0)
		expect(countCjk(zh.description)).toBeGreaterThan(0)
		expect(zh.promptGuidelines.length).toBeGreaterThan(0)
		for (const guideline of zh.promptGuidelines) {
			expect(guideline.includes("delegate_to_choices")).toBe(true)
		}
	})

	it("forwards stages/genre/tags/language/signal to the stage runner and returns an English summary", async () => {
		const result = makeRunResult("en", ["writing_patterns source unavailable"])
		runNovelChoicesMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerChoicesTool(pi)
		const tool = pi.get("delegate_to_choices")
		const signal = new AbortController().signal
		const toolResult = (await tool.execute(
			"call-1",
			{ stages: ["tropes"], genre: ["fantasy"], tags: ["heist"], language: "en" },
			signal,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelChoicesMock).toHaveBeenCalledWith(expect.anything(), {
			stages: ["tropes"],
			genre: ["fantasy"],
			tags: ["heist"],
			language: "en",
			signal,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				"Choices run complete (language=en, status=approved).",
				"- approved: story/choices/tropes.yaml",
				"- rolled-back: story/choices/plot.yaml",
				"- warning: writing_patterns source unavailable",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("formats the Chinese summary and omits warning lines when there are none", async () => {
		const result = makeRunResult("zh", [])
		runNovelChoicesMock.mockResolvedValueOnce(result)
		const pi = makeFakePi()
		registerChoicesTool(pi)
		const tool = pi.get("delegate_to_choices")
		const toolResult = (await tool.execute(
			"call-1",
			{ language: "zh" },
			undefined,
			undefined,
			makeFakeCtx({ cwd: tmpDir }),
		)) as ToolResult

		expect(runNovelChoicesMock).toHaveBeenCalledWith(expect.anything(), {
			stages: undefined,
			genre: undefined,
			tags: undefined,
			language: "zh",
			signal: undefined,
		})
		expect(toolResult.content[0]?.text).toBe(
			[
				`选择运行完成（语言：zh，状态：approved）。`,
				"- approved: story/choices/tropes.yaml",
				"- rolled-back: story/choices/plot.yaml",
			].join("\n"),
		)
		expect(toolResult.details).toBe(result)
	})

	it("propagates stage-runner errors (gating itself is covered by tests/choices.test.ts)", async () => {
		runNovelChoicesMock.mockRejectedValueOnce(new Error("story/premise.md is missing or empty"))
		const pi = makeFakePi()
		registerChoicesTool(pi)
		const tool = pi.get("delegate_to_choices")
		await expect(
			tool.execute(
				"call-1",
				{ language: "en" },
				undefined,
				undefined,
				makeFakeCtx({ cwd: tmpDir }),
			),
		).rejects.toThrow(/premise/)
	})
})
