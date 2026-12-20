/**
 * Tests for the `delegate_to_bible` pi tool wrapper
 * (extensions/tools/bible.ts).
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { registerBibleTool } from "../extensions/tools/bible.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-bible-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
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

	it("rejects with the premise error and opens no gate when premise is missing", async () => {
		const pi = makeFakePi()
		registerBibleTool(pi)
		let llmCalls = 0
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "fake-model" },
			modelRegistry: {
				complete: async () => {
					llmCalls++
					throw new Error("LLM should not be called")
				},
			},
		})
		const tool = pi.get("delegate_to_bible")
		await expect(
			tool.execute("call-1", { stages: ["world"], language: "en" }, undefined, undefined, ctx),
		).rejects.toThrow(/premise/i)
		expect(llmCalls).toBe(0)
	})
})
