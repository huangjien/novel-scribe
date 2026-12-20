/**
 * Prompt registry integrity (design P2).
 *
 * Guards both directions: an orphan prompt file on disk fails the exact
 * set comparison, and a missing prompt file fails the loader round-trip.
 */

import { existsSync, readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
	AGENT_NAMES,
	loadAgentPrompt,
	loadStagePrompt,
	STAGE_NAMES,
} from "../extensions/i18n/prompts.ts"

const PROMPTS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "prompts")

function mdFiles(dir: string): string[] {
	if (!existsSync(dir)) return []
	return readdirSync(dir)
		.filter((name) => name.endsWith(".md"))
		.sort()
}

function expectedFiles(names: readonly string[]): string[] {
	return names.map((name) => `${name}.md`).sort()
}

describe("prompt registry — disk matches manifests", () => {
	it("English agent prompts match AGENT_NAMES exactly", () => {
		expect(mdFiles(PROMPTS_ROOT)).toEqual(expectedFiles(AGENT_NAMES))
	})

	it("Chinese agent prompts match AGENT_NAMES exactly", () => {
		expect(mdFiles(join(PROMPTS_ROOT, "zh"))).toEqual(expectedFiles(AGENT_NAMES))
	})

	it("English stage prompts match STAGE_NAMES exactly", () => {
		expect(mdFiles(join(PROMPTS_ROOT, "stages"))).toEqual(expectedFiles(STAGE_NAMES))
	})

	it("Chinese stage prompts match STAGE_NAMES exactly", () => {
		expect(mdFiles(join(PROMPTS_ROOT, "zh", "stages"))).toEqual(expectedFiles(STAGE_NAMES))
	})

	it("loads every agent prompt in both languages", () => {
		for (const agent of AGENT_NAMES) {
			for (const lang of ["en", "zh"] as const) {
				const content = loadAgentPrompt(agent, lang)
				expect(content.length, `${agent}/${lang}`).toBeGreaterThan(0)
			}
		}
	})

	it("loads every stage prompt in both languages", () => {
		for (const stage of STAGE_NAMES) {
			for (const lang of ["en", "zh"] as const) {
				const content = loadStagePrompt(stage, lang)
				expect(content.length, `${stage}/${lang}`).toBeGreaterThan(0)
			}
		}
	})
})
