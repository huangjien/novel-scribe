/**
 * Tests for the opt-in planner upstream gate
 * (extensions/stages/planner-gate.ts) and its integration with
 * `delegate_to_planner`.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerPlannerAgent } from "../extensions/agents/planner.ts"
import {
	beatSheetPath,
	enforcePlannerUpstreamGate,
	extractChapterNumberFromPath,
	readBeatSheetExcerpt,
} from "../extensions/stages/planner-gate.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `planner-gate-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(
		join(tmpDir, ".pi", "settings.json"),
		JSON.stringify({ wikiDbPath: join(tmpDir, "no-wiki.db") }),
		"utf8",
	)
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	vi.restoreAllMocks()
})

function makeBeatsDir(): void {
	mkdirSync(join(tmpDir, "story", "beats"), { recursive: true })
}

function writeBeat(chapter: number, text: string): string {
	makeBeatsDir()
	const path = beatSheetPath(tmpDir, chapter)
	writeFileSync(path, text, "utf8")
	return path
}

function writeOutline(): void {
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "outline.md"), "# Outline\n", "utf8")
}

function writeChapter(fileName: string, chapter: number): string {
	const dir = join(tmpDir, "chapters")
	mkdirSync(dir, { recursive: true })
	const path = join(dir, fileName)
	writeFileSync(path, `---\nchapter: ${chapter}\nstatus: planned\n---\n\nBody.\n`, "utf8")
	return path
}

function extractJsonPayload(userMessage: string): Record<string, unknown> {
	const match = /```\n([\s\S]*?)\n```/.exec(userMessage)
	if (!match?.[1]) throw new Error("payload not found in user message")
	return JSON.parse(match[1]) as Record<string, unknown>
}

const SINGLE_PLAN = [
	"```yaml",
	"id: opening",
	"pov: sara",
	"beats: [setup]",
	"template_refs:",
	'  - { table: scene_templates, id: "st-001", how_used: "opening beat skeleton" }',
	"```",
].join("\n")

const BATCH_PLANS = [
	"```yaml",
	"chapters:",
	"  - id: opening",
	"    pov: sara",
	"    template_refs:",
	'      - { table: scene_templates, id: "st-001", how_used: "beat skeleton" }',
	"  - id: rising",
	"    pov: sara",
	"    template_refs:",
	'      - { table: scene_templates, id: "st-001", how_used: "beat skeleton" }',
	"```",
].join("\n")

describe("planner-gate helpers", () => {
	it("extracts chapter numbers from NNNN.md basenames", () => {
		expect(extractChapterNumberFromPath("/repo/chapters/0007.md")).toBe(7)
		expect(extractChapterNumberFromPath("12.md")).toBe(12)
		expect(extractChapterNumberFromPath("/repo/chapters/abc.md")).toBeNull()
		expect(extractChapterNumberFromPath("/repo/chapters/0001.txt")).toBeNull()
	})

	it("builds zero-padded beat sheet paths", () => {
		expect(beatSheetPath("/repo", 3)).toBe(join("/repo", "story", "beats", "chapter-0003.md"))
	})

	it("passes when story/beats does not exist", () => {
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				requireOutline: true,
				lang: "en",
			}),
		).not.toThrow()
	})

	it("throws for a missing beat sheet naming the expected path", () => {
		makeBeatsDir()
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				lang: "en",
			}),
		).toThrow(/story\/beats\/chapter-0001\.md/)
	})

	it("passes when the finalized beat sheet exists", () => {
		writeBeat(1, "# Chapter 1\n")
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				lang: "en",
			}),
		).not.toThrow()
	})

	it("throws when a beat sheet draft is pending", () => {
		writeBeat(1, "# Chapter 1\n")
		writeFileSync(`${beatSheetPath(tmpDir, 1)}.draft`, "pending", "utf8")
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				lang: "en",
			}),
		).toThrow(/story\/beats\/chapter-0001\.md\.draft pending/)
	})

	it("requires a finalized outline when requireOutline is set", () => {
		writeBeat(1, "# Chapter 1\n")
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				requireOutline: true,
				lang: "en",
			}),
		).toThrow(/story\/outline\.md missing/)

		writeOutline()
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				requireOutline: true,
				lang: "en",
			}),
		).not.toThrow()

		writeFileSync(join(tmpDir, "story", "outline.md.draft"), "pending", "utf8")
		expect(() =>
			enforcePlannerUpstreamGate({
				novelRepo: tmpDir,
				chapterNumbers: [1],
				requireOutline: true,
				lang: "en",
			}),
		).toThrow(/story\/outline\.md\.draft pending/)
	})

	it("reads and truncates beat sheet excerpts", () => {
		expect(readBeatSheetExcerpt(tmpDir, 1)).toBeNull()
		makeBeatsDir()
		expect(readBeatSheetExcerpt(tmpDir, 1)).toBeNull()
		const longText = `  ${"B".repeat(1000)}  `
		writeBeat(1, longText)
		expect(readBeatSheetExcerpt(tmpDir, 1)).toBe("B".repeat(600))
		expect(readBeatSheetExcerpt(tmpDir, 1, 50)).toBe("B".repeat(50))
		writeBeat(2, "  short beat sheet  ")
		expect(readBeatSheetExcerpt(tmpDir, 2)).toBe("short beat sheet")
	})
})

describe("delegate_to_planner — upstream gate integration", () => {
	it("rejects with zero LLM calls when story/beats exists but the beat sheet is missing", async () => {
		makeBeatsDir()
		const chapterPath = writeChapter("0001.md", 1)
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn()
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/story\/beats\/chapter-0001\.md/)
		expect(complete).not.toHaveBeenCalled()
	})

	it("plans with the beat sheet excerpt injected when the beat sheet is finalized", async () => {
		const fullBeat = `# Beat Sheet\n${"x".repeat(1000)}`
		writeBeat(1, fullBeat)
		const chapterPath = writeChapter("0001.md", 1)
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: SINGLE_PLAN }],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		const result = (await tool.execute(
			"c",
			{ chapter_id: chapterPath },
			undefined,
			undefined,
			ctx,
		)) as { details: { plan: Record<string, unknown> } }

		expect(complete).toHaveBeenCalledTimes(1)
		expect(result.details.plan.id).toBe("opening")
		const call = complete.mock.calls[0] as unknown[]
		const context = call[1] as { messages: Array<{ content: string }> }
		const payload = extractJsonPayload(context.messages[0]?.content ?? "")
		expect(payload.beatSheet).toBe(fullBeat.slice(0, 600))
	})

	it("still plans in repos without story/beats (existing behavior)", async () => {
		const chapterPath = writeChapter("0001.md", 1)
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: SINGLE_PLAN }],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx)

		expect(complete).toHaveBeenCalledTimes(1)
		const call = complete.mock.calls[0] as unknown[]
		const context = call[1] as { messages: Array<{ content: string }> }
		const payload = extractJsonPayload(context.messages[0]?.content ?? "")
		expect(payload.beatSheet).toBeNull()
	})

	it("batch gate requires outline.md when story/beats exists, then injects each chapter's beatSheet", async () => {
		writeBeat(1, "Beat one excerpt")
		writeBeat(2, "Beat two excerpt")
		writeChapter("0001.md", 1)
		writeChapter("0002.md", 2)
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: BATCH_PLANS }],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")

		await expect(
			tool.execute("c", { chapter_id: "0001.md", chapters: 2 }, undefined, undefined, ctx),
		).rejects.toThrow(/story\/outline\.md missing/)
		expect(complete).not.toHaveBeenCalled()

		writeOutline()
		const result = (await tool.execute(
			"c",
			{ chapter_id: "0001.md", chapters: 2 },
			undefined,
			undefined,
			ctx,
		)) as { details: { persisted: string[] } }
		expect(result.details.persisted).toHaveLength(2)
		expect(complete).toHaveBeenCalledTimes(1)

		const call = complete.mock.calls[0] as unknown[]
		const context = call[1] as { messages: Array<{ content: string }> }
		const payload = extractJsonPayload(context.messages[0]?.content ?? "")
		const chapters = payload.chapters as Array<{ beatSheet: string | null }>
		expect(chapters).toHaveLength(2)
		expect(chapters[0]?.beatSheet).toBe("Beat one excerpt")
		expect(chapters[1]?.beatSheet).toBe("Beat two excerpt")
	})
})
