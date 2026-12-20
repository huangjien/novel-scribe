/**
 * Tests for the `delegate_to_outline` pi tool wrapper
 * (extensions/tools/outline.ts).
 */

import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { toolStrings } from "../extensions/i18n/index.ts"
import { registerOutlineTool } from "../extensions/tools/outline.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `tool-outline-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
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

	it("rejects with the premise error and makes no LLM call when premise is missing", async () => {
		const pi = makeFakePi()
		registerOutlineTool(pi)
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
		const tool = pi.get("delegate_to_outline")
		await expect(
			tool.execute("call-1", { language: "en" }, undefined, undefined, ctx),
		).rejects.toThrow(/premise/i)
		expect(llmCalls).toBe(0)
	})

	it("rejects before any LLM call when the bible prerequisite is missing", async () => {
		mkdirSync(join(tmpDir, "story"), { recursive: true })
		const pi = makeFakePi()
		registerOutlineTool(pi)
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
		const tool = pi.get("delegate_to_outline")
		await expect(
			tool.execute(
				"call-1",
				{ language: "en", premise: "A fresh premise." },
				undefined,
				undefined,
				ctx,
			),
		).rejects.toThrow(/world\/world\.md/)
		expect(llmCalls).toBe(0)
	})
})
