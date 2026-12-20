/**
 * Tests for the outline stage runner (extensions/stages/outline.ts).
 * Uses a temp SQLite corpus DB, a fake LLM, and a fake editor injection.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { loadStagePrompt } from "../extensions/i18n/prompts.ts"
import { loadRouteTable } from "../extensions/orchestrator/route.ts"
import { runNovelOutline } from "../extensions/stages/outline.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"
import { parseFrontmatter } from "../extensions/workflow/status.ts"

const PROMPTS_SCHEMA = `
CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  prompt_key TEXT NOT NULL,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'supabase',
  UNIQUE (user_id, prompt_key, language)
);
`

const STORY_LINES_SCHEMA = `
CREATE TABLE story_lines (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  content TEXT,
  language TEXT
);
`

const WST_PROMPT_EN = "EN snowflake page prompt used at runtime."

let tmpDir = ""
let dbPath = ""

function seedDb(path: string, options: { prompts?: boolean } = {}): void {
	const db = new DatabaseSync(path)
	db.exec(STORY_LINES_SCHEMA)
	const insertLine = db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	)
	insertLine.run("sl-en-1", "Hero's Journey", "en", "Hero's journey structure content.", "en")
	insertLine.run("sl-zh-1", "三幕式", "zh", "中文三幕式结构内容", "zh")
	if (options.prompts !== false) {
		db.exec(PROMPTS_SCHEMA)
		const insertPrompt = db.prepare(
			`INSERT INTO prompts (id, user_id, prompt_key, language, content, is_public, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
		)
		insertPrompt.run(
			"p-en",
			"user-1",
			"system.snowflake_page",
			"en",
			WST_PROMPT_EN,
			"2026-01-01T00:00:00Z",
			"2026-01-01T00:00:00Z",
		)
		insertPrompt.run(
			"p-zh",
			"user-1",
			"system.snowflake_page",
			"zh",
			"中文雪花页运行时提示词。",
			"2026-01-01T00:00:00Z",
			"2026-01-01T00:00:00Z",
		)
	}
	db.close()
}

function writeFinalizedBible(): void {
	mkdirSync(join(tmpDir, "world"), { recursive: true })
	writeFileSync(
		join(tmpDir, "world", "world.md"),
		"# World\nFrozen coast and long night.\n",
		"utf8",
	)
	writeFileSync(
		join(tmpDir, "world", "politics.md"),
		"# Politics\nA council rules the coast.\n",
		"utf8",
	)
	mkdirSync(join(tmpDir, "characters", "sara"), { recursive: true })
	writeFileSync(
		join(tmpDir, "characters", "sara", "profile.yaml"),
		"id: sara\nname: Sara\nrole: protagonist\n",
		"utf8",
	)
	writeFileSync(
		join(tmpDir, "characters", "sara", "arc.yaml"),
		"character_id: sara\nstage: act-1\n",
		"utf8",
	)
}

function outlineYaml(
	structureId: string,
	options: { paragraphs?: number; kind?: string } = {},
): string {
	const kind = options.kind ?? "bright"
	const count = options.paragraphs ?? 3
	const paragraphs = Array.from({ length: count }, (_, i) => {
		const n = i + 1
		return [
			`    - id: p${n}`,
			`      summary: "Summary ${n}"`,
			`      characters: ["sara"]`,
			`      goal: "Goal ${n}"`,
			`      conflict_role: "Conflict role ${n}"`,
			`      arc_direction: "Arc direction ${n}"`,
		].join("\n")
	}).join("\n")
	return `\`\`\`yaml
outline:
  paragraphs:
${paragraphs}
  story_lines:
    - id: sara-investigation
      kind: ${kind}
      active: true
      objective: "Find the seal"
      current_state: "Commission accepted"
      next_milestone: "Breaks the seal"
      hidden_information: "The witness lied"
      planned_reveal: 5
    - id: council-scheme
      kind: dark
      objective: "Keep the council in power"
      current_state: "Quiet control"
      next_milestone: null
      hidden_information: null
      planned_reveal: null
  template_refs:
    - table: story_lines
      id: "${structureId}"
      how_used: "Selected outline structure"
\`\`\``
}

function defaultResponse(structureId: string): string {
	return outlineYaml(structureId)
}

interface RecordedCall {
	readonly systemPrompt: string
	readonly userMessage: string
}

function makeSession(respond: (structureId: string) => string = defaultResponse): {
	ctx: ExtensionContext
	calls: RecordedCall[]
} {
	const calls: RecordedCall[] = []
	const complete = async (
		_model: unknown,
		context: {
			systemPrompt: string
			messages: ReadonlyArray<{ content: string }>
		},
	): Promise<{ content: Array<{ type: string; text: string }> }> => {
		const userMessage = context.messages[0]?.content ?? ""
		calls.push({ systemPrompt: context.systemPrompt, userMessage })
		const match = /```json\n([\s\S]*?)\n```/.exec(userMessage)
		const packet = match?.[1]
			? (JSON.parse(match[1]) as Record<string, unknown>)
			: ({} as Record<string, unknown>)
		const structure = packet.structure as { id?: unknown } | undefined
		const structureId = typeof structure?.id === "string" ? structure.id : ""
		return { content: [{ type: "text", text: respond(structureId) }] }
	}
	const ctx = {
		cwd: tmpDir,
		model: { id: "fake-model" },
		modelRegistry: { complete },
		ui: { notify: () => {}, setWidget: () => {} },
	} as unknown as ExtensionContext
	return { ctx, calls }
}

function parsePacket(userMessage: string): Record<string, unknown> {
	const match = /```json\n([\s\S]*?)\n```/.exec(userMessage)
	if (!match?.[1]) throw new Error("packet not found in user message")
	return JSON.parse(match[1]) as Record<string, unknown>
}

function makeEditorInjection(options: { reject?: (path: string) => boolean } = {}): {
	injection: EditorInjection
	opened: string[]
} {
	const counts = new Map<string, number>()
	const opened: string[] = []
	const injection: EditorInjection = {
		spawn: ((_command: string, args: readonly string[]) => {
			const target = args[args.length - 1] ?? ""
			opened.push(target)
			const child = new EventEmitter()
			queueMicrotask(() => child.emit("exit", 0))
			return child as never
		}) as unknown as SpawnFn,
		stat: ((path: string) => {
			const next = (counts.get(path) ?? 0) + 1
			counts.set(path, next)
			const rejected = options.reject?.(path) ?? false
			return { mtimeMs: rejected ? 1 : next } as never
		}) as unknown as StatFn,
	}
	return { injection, opened }
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `outline-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "A rogue archivist on a frozen coast.", "utf8")
	writeFinalizedBible()
	dbPath = join(tmpDir, "corpus.db")
	seedDb(dbPath)
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(
		join(tmpDir, ".pi", "settings.json"),
		JSON.stringify({ wikiDbPath: dbPath }),
		"utf8",
	)
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("runNovelOutline", () => {
	it("runs one LLM call and gates outline.md then story-lines.yaml", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(1)
		expect(result.novelRepo).toBe(tmpDir)
		expect(result.language).toBe("en")
		expect(result.status).toBe("approved")
		expect(result.structure).toEqual({
			id: "sl-en-1",
			title: "Hero's Journey",
			language: "en",
		})
		expect(result.warnings).toEqual([])
		expect(result.artifacts.map((a) => a.outcome)).toEqual([
			"approved-as-stated",
			"approved-as-stated",
		])
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("outline", "en"))
		expect(session.calls[0]?.userMessage).toContain("Working language: en")
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect(packet.stage).toBe("outline")
		expect(packet.wstPrompt).toBe(WST_PROMPT_EN)
		expect(packet.wstPromptLanguage).toBe("en")
		expect(packet.wstPromptWarning).toBeUndefined()
		const structure = packet.structure as Record<string, unknown>
		expect(structure.id).toBe("sl-en-1")

		const outlinePath = join(tmpDir, "story", "outline.md")
		const storyLinesPath = join(tmpDir, "story", "story-lines.yaml")
		const outlineDraft = join(tmpDir, "story", "outline.md.draft")
		const storyLinesDraft = join(tmpDir, "story", "story-lines.yaml.draft")
		expect(existsSync(outlinePath)).toBe(true)
		expect(existsSync(storyLinesPath)).toBe(true)
		expect(existsSync(outlineDraft)).toBe(false)
		expect(existsSync(storyLinesDraft)).toBe(false)
		expect(editor.opened).toEqual([outlineDraft, storyLinesDraft])

		const outline = parseFrontmatter(readFileSync(outlinePath, "utf8"))
		expect(outline.frontmatter.template_refs).toEqual([
			{ table: "story_lines", id: "sl-en-1", how_used: "Selected outline structure" },
		])
		expect(outline.body).toContain("# Outline — Hero's Journey")
		expect(outline.body).toContain("## 1. p1")
		expect(outline.body).toContain("**Summary:** Summary 1")
		expect(outline.body).toContain("**Characters:** sara")
		expect(outline.body).toContain("**Goal:** Goal 1")
		expect(outline.body).toContain("**Conflict role:** Conflict role 1")
		expect(outline.body).toContain("**Arc progress:** Arc direction 1")

		const storyLines = yaml.load(readFileSync(storyLinesPath, "utf8")) as Record<string, unknown>
		expect(storyLines.template_refs).toEqual([
			{ table: "story_lines", id: "sl-en-1", how_used: "Selected outline structure" },
		])
		const lines = storyLines.lines as Record<string, unknown>[]
		expect(lines).toHaveLength(2)
		const first = lines[0]
		if (!first) throw new Error("expected first story line")
		expect(first.id).toBe("sara-investigation")
		expect(first.kind).toBe("bright")
		expect(first.active).toBe(true)
		expect(first.objective).toBe("Find the seal")
		expect(first.current_state).toBe("Commission accepted")
		expect(first.next_milestone).toBe("Breaks the seal")
		expect(first.hidden_information).toBe("The witness lied")
		expect(first.planned_reveal).toBe(5)
		expect(Object.keys(first)).toEqual([
			"id",
			"kind",
			"objective",
			"current_state",
			"next_milestone",
			"hidden_information",
			"planned_reveal",
			"active",
		])
		const second = lines[1]
		expect(second?.active).toBe(true)
		expect(second?.next_milestone).toBeNull()
		expect(second?.hidden_information).toBeNull()
		expect(second?.planned_reveal).toBeNull()
	})

	it("warns and continues with the local prompt when wst prompt lookup fails", async () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DROP TABLE prompts")
		db.close()
		_resetWikiDbCache()

		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(result.warnings.length).toBeGreaterThan(0)
		const warning = result.warnings[0] ?? ""
		expect(warning).toContain("system.snowflake_page")
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("outline", "en"))
		expect(session.calls[0]?.userMessage).toContain(warning)
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect(packet.wstPrompt).toBeNull()
		expect(packet.wstPromptWarning).toBe(warning)
		expect(existsSync(join(tmpDir, "story", "outline.md"))).toBe(true)
		expect(existsSync(join(tmpDir, "story", "story-lines.yaml"))).toBe(true)
	})

	it("throws when a bible prerequisite is missing or a draft is pending, with 0 LLM calls", async () => {
		rmSync(join(tmpDir, "world", "world.md"))
		writeFileSync(join(tmpDir, "world", "politics.md.draft"), "draft", "utf8")
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/world\/world\.md.*politics\.md\.draft/)
		expect(session.calls).toHaveLength(0)
	})

	it("requires at least one finalized character profile", async () => {
		rmSync(join(tmpDir, "characters", "sara", "profile.yaml"))
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/characters\/\*\/profile\.yaml/)
		expect(session.calls).toHaveLength(0)
	})

	it("throws a premise error when story/premise.md is missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/premise/i)
		expect(session.calls).toHaveLength(0)
	})

	it("creates story/premise.md from the premise option when missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const session = makeSession()
		const editor = makeEditorInjection()
		await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "en",
			premise: "  A new archived premise.  ",
		})
		expect(readFileSync(join(tmpDir, "story", "premise.md"), "utf8")).toBe(
			"A new archived premise.\n",
		)
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect(packet.premise).toBe("A new archived premise.")
	})

	it("deletes the draft, stops, and creates no finals on rollback", async () => {
		const session = makeSession()
		const editor = makeEditorInjection({ reject: () => true })
		const result = await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(result.status).toBe("rolled-back")
		expect(result.artifacts).toHaveLength(1)
		expect(result.artifacts[0]?.outcome).toBe("rolled-back")
		expect(editor.opened).toEqual([join(tmpDir, "story", "outline.md.draft")])
		expect(existsSync(join(tmpDir, "story", "outline.md.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "outline.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "story-lines.yaml.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "story-lines.yaml"))).toBe(false)
	})

	it("rejects outline output with fewer than 3 paragraphs", async () => {
		const session = makeSession((id) => outlineYaml(id, { paragraphs: 2 }))
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/invalid LLM output/i)
		expect(existsSync(join(tmpDir, "story", "outline.md"))).toBe(false)
	})

	it("rejects a story line with an invalid kind", async () => {
		const session = makeSession((id) => outlineYaml(id, { kind: "mystery" }))
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects when template_refs is missing", async () => {
		const session = makeSession(
			() => `\`\`\`yaml
outline:
  paragraphs:
    - id: p1
      summary: "S1"
      characters: ["sara"]
      goal: "G1"
      conflict_role: "C1"
      arc_direction: "A1"
    - id: p2
      summary: "S2"
      characters: ["sara"]
      goal: "G2"
      conflict_role: "C2"
      arc_direction: "A2"
    - id: p3
      summary: "S3"
      characters: ["sara"]
      goal: "G3"
      conflict_role: "C3"
      arc_direction: "A3"
  story_lines:
    - id: line-one
      kind: bright
      objective: "Obj"
      current_state: "State"
\`\`\``,
		)
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/template_refs/i)
	})

	it("rejects template_refs not in the candidate set", async () => {
		const session = makeSession((id) =>
			outlineYaml(id).replace(/id: "[^"]+"/, 'id: "sl-not-in-candidates"'),
		)
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/template_refs/i)
	})

	it("uses the explicit structure option in the packet and cites it", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "en",
			structure: "sl-zh-1",
		})
		expect(result.structure).toEqual({
			id: "sl-zh-1",
			title: "三幕式",
			language: "zh",
		})
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect((packet.structure as Record<string, unknown>).id).toBe("sl-zh-1")
		const refs = packet.wikiReferences as { candidates: Array<{ id: string }> }
		expect(refs.candidates.map((c) => c.id)).toEqual(["sl-zh-1"])
		const storyLines = yaml.load(
			readFileSync(join(tmpDir, "story", "story-lines.yaml"), "utf8"),
		) as Record<string, unknown>
		const templateRefs = storyLines.template_refs as Array<{ id: string }>
		expect(templateRefs[0]?.id).toBe("sl-zh-1")
	})

	it("throws outline_structure_not_found for an unknown structure id", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelOutline(session.ctx, {
				injection: editor.injection,
				language: "en",
				structure: "missing-id",
			}),
		).rejects.toThrow(/structure unavailable/i)
		expect(session.calls).toHaveLength(0)
	})

	it("writes Chinese labels when language is zh", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelOutline(session.ctx, {
			injection: editor.injection,
			language: "zh",
		})
		expect(result.structure?.id).toBe("sl-zh-1")
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("outline", "zh"))
		const outlinePath = join(tmpDir, "story", "outline.md")
		const content = readFileSync(outlinePath, "utf8")
		expect(content).toContain("# 大纲 —— 三幕式")
		expect(content).toContain("摘要")
		expect(content).toContain("人物")
		expect(content).toContain("目标")
		expect(content).toContain("冲突作用")
		expect(content).toContain("弧线推进")
	})

	it("routes build_outline through the route table to the outline primary", () => {
		const table = loadRouteTable(resolve(process.cwd(), "config/route.yaml"))
		const route = table.routes.find((r) => r.intent === "build_outline")
		expect(route?.agents.primary).toBe("outline")
		expect(route?.agents.support).toContain("wiki_search")
		expect(route?.triggers.keywords).toEqual(["story outline", "plot outline", "novel outline"])
		expect(route?.triggers.keywords).not.toContain("outline")
		expect(route?.priority).toBe(97)
	})
})
