/**
 * Tests for stage prompt loading (ADR-0014 §2 / design §4.0).
 */

import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { loadStagePrompt, STAGE_NAMES, type StageName } from "../extensions/i18n/prompts.ts"

const PROMPTS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "prompts")

const REQUIRED_SECTIONS = {
	en: [
		"## Identity",
		"## Core Objective",
		"## Input Contract",
		"## Critical Constraints",
		"## Procedure",
		"## Output Schema",
		"## Anti-patterns",
		"## Failure conditions",
	],
	zh: [
		"## 身份",
		"## 核心目标",
		"## 输入契约",
		"## 硬约束",
		"## 流程",
		"## 输出模式",
		"## 反模式",
		"## 失败条件",
	],
} as const

describe("stage prompt registry", () => {
	it("exposes the upstream stage names in order", () => {
		expect(STAGE_NAMES).toEqual(["bible", "outline", "beats", "choices", "quality"])
	})

	it("loads the English bible prompt with all eight sections", () => {
		const content = loadStagePrompt("bible", "en")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.en) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "stages", "bible.md"), "utf8"))
	})

	it("loads the Chinese bible prompt with all eight sections", () => {
		const content = loadStagePrompt("bible", "zh")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.zh) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "zh", "stages", "bible.md"), "utf8"))
	})

	it("keeps the Chinese prompt distinct from English", () => {
		expect(loadStagePrompt("bible", "zh")).not.toBe(loadStagePrompt("bible", "en"))
	})

	it("loads the English outline prompt with all eight sections", () => {
		const content = loadStagePrompt("outline", "en")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.en) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "stages", "outline.md"), "utf8"))
		expect(content).toContain("outline:")
		expect(content).toContain("story_lines")
		expect(content).toContain("template_refs")
		expect(content).toContain("wstPrompt")
	})

	it("loads the Chinese outline prompt with all eight sections", () => {
		const content = loadStagePrompt("outline", "zh")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.zh) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "zh", "stages", "outline.md"), "utf8"))
		expect(content).toContain("outline:")
		expect(content).toContain("story_lines")
		expect(content).toContain("template_refs")
		expect(content).toContain("wstPrompt")
	})

	it("keeps the Chinese outline prompt distinct from English", () => {
		expect(loadStagePrompt("outline", "zh")).not.toBe(loadStagePrompt("outline", "en"))
	})

	it("loads the English beats prompt with all eight sections", () => {
		const content = loadStagePrompt("beats", "en")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.en) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "stages", "beats.md"), "utf8"))
		expect(content).toContain("chapter_beat:")
		expect(content).toContain("template_refs")
		expect(content).toContain("foreshadowing")
	})

	it("loads the Chinese beats prompt with all eight sections", () => {
		const content = loadStagePrompt("beats", "zh")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.zh) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "zh", "stages", "beats.md"), "utf8"))
		expect(content).toContain("chapter_beat:")
		expect(content).toContain("template_refs")
		expect(content).toContain("foreshadowing")
	})

	it("keeps the Chinese beats prompt distinct from English", () => {
		expect(loadStagePrompt("beats", "zh")).not.toBe(loadStagePrompt("beats", "en"))
	})

	it("loads the English choices prompt with all eight sections", () => {
		const content = loadStagePrompt("choices", "en")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.en) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "stages", "choices.md"), "utf8"))
		expect(content).toContain("choices:")
		expect(content).toContain("template_ref")
		expect(content).toContain("alternatives")
		expect(content).toContain("why_fits")
		expect(content).toContain("risks")
		expect(content).toContain("refining")
		expect(content).toContain("refined")
	})

	it("loads the Chinese choices prompt with all eight sections", () => {
		const content = loadStagePrompt("choices", "zh")
		expect(content.length).toBeGreaterThan(0)
		for (const section of REQUIRED_SECTIONS.zh) {
			expect(content.includes(section), `missing "${section}"`).toBe(true)
		}
		expect(content).toBe(readFileSync(join(PROMPTS_ROOT, "zh", "stages", "choices.md"), "utf8"))
		expect(content).toContain("choices:")
		expect(content).toContain("template_ref")
		expect(content).toContain("alternatives")
		expect(content).toContain("why_fits")
		expect(content).toContain("risks")
		expect(content).toContain("refining")
		expect(content).toContain("refined")
	})

	it("keeps the Chinese choices prompt distinct from English", () => {
		expect(loadStagePrompt("choices", "zh")).not.toBe(loadStagePrompt("choices", "en"))
	})

	it("loads the quality prompts with all eight sections in both languages", () => {
		for (const lang of ["en", "zh"] as const) {
			const content = loadStagePrompt("quality", lang)
			for (const section of REQUIRED_SECTIONS[lang]) {
				expect(content.includes(section), `${lang}: missing "${section}"`).toBe(true)
			}
			expect(content).toContain("axes:")
		}
	})

	it("throws for an unknown stage", () => {
		expect(() => loadStagePrompt("not-a-stage" as StageName, "en")).toThrow(
			/stage prompt not found/,
		)
	})
})
