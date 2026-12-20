/**
 * Tests for the beats stage runner (extensions/stages/beats.ts).
 * Uses a temp SQLite corpus DB, a fake LLM, and a fake editor injection.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { loadStagePrompt } from "../extensions/i18n/prompts.ts"
import { loadRouteTable } from "../extensions/orchestrator/route.ts"
import { runNovelBeats } from "../extensions/stages/beats.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"
import { parseFrontmatter } from "../extensions/workflow/status.ts"

const SCHEMA = `
CREATE TABLE story_lines (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	description TEXT,
	content TEXT,
	language TEXT
);
CREATE TABLE scene_templates (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	scene_summaries TEXT,
	scene_synopses TEXT,
	language_code TEXT
);
`

let tmpDir = ""
let dbPath = ""

function seedDb(): void {
	const db = new DatabaseSync(dbPath)
	db.exec(SCHEMA)
	db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	).run("sl-en-1", "Hero's Journey", "en", "Hero's journey structure content.", "en")
	const insertScene = db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	)
	insertScene.run("st-1", "Scene One", "A quiet harbour scene.", "", "en")
	insertScene.run("st-2", "Scene Two", "A council chamber scene.", "", "en")
	db.close()
}

function writeOutline(): void {
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(
		join(tmpDir, "story", "outline.md"),
		[
			"---",
			"template_refs:",
			"  - table: story_lines",
			"    id: sl-en-1",
			'    how_used: "Selected outline structure"',
			"---",
			"",
			"# Outline — Hero's Journey",
			"",
			"## 1. p1",
			"- **Summary:** A rogue archivist opens the seal.",
		].join("\n"),
		"utf8",
	)
	writeFileSync(
		join(tmpDir, "story", "story-lines.yaml"),
		"lines:\n  - id: sara-investigation\n    active: true\n",
		"utf8",
	)
}

function writeBible(): void {
	mkdirSync(join(tmpDir, "world"), { recursive: true })
	writeFileSync(join(tmpDir, "world", "world.md"), "Frozen coast and long night.", "utf8")
	writeFileSync(join(tmpDir, "world", "politics.md"), "A council rules the coast.", "utf8")
	mkdirSync(join(tmpDir, "characters", "sara"), { recursive: true })
	writeFileSync(
		join(tmpDir, "characters", "sara", "profile.yaml"),
		"id: sara\nname: Sara\n",
		"utf8",
	)
}

function beatsYaml(
	chapter: number,
	structureId: string,
	options: { sceneId?: string; beats?: string[]; foreshadowing?: string } = {},
): string {
	const sceneId = options.sceneId ?? "st-1"
	const beats = options.beats ?? ["Open the seal", "Confront the council"]
	const foreshadowing =
		options.foreshadowing ?? '  foreshadowing:\n    plant: ["A cracked key"]\n    payoff: []'
	return `\`\`\`yaml
chapter_beat:
  chapter: ${chapter}
  title: "Title ${chapter}"
  objective: "Objective ${chapter}"
  conflict: "Conflict ${chapter}"
  cast: ["sara"]
  story_lines: ["sara-investigation"]
  beats:
${beats.map((beat) => `    - "${beat}"`).join("\n")}
${foreshadowing}
  template_refs:
    - { table: story_lines, id: "${structureId}", how_used: "beat skeleton" }
    - { table: scene_templates, id: "${sceneId}", how_used: "scene skeleton" }
\`\`\``
}

interface RecordedCall {
	readonly systemPrompt: string
	readonly userMessage: string
}

function defaultResponse(packet: Record<string, unknown>): string {
	const chapter = typeof packet.chapter === "number" ? packet.chapter : 1
	const structure = packet.structure as { id?: unknown } | undefined
	const structureId = typeof structure?.id === "string" ? structure.id : ""
	return beatsYaml(chapter, structureId)
}

function makeSession(
	respond: (packet: Record<string, unknown>, chapter: number) => string = defaultResponse,
): {
	ctx: ExtensionContext
	calls: RecordedCall[]
} {
	const calls: RecordedCall[] = []
	const complete = async (
		_model: unknown,
		context: { systemPrompt: string; messages: ReadonlyArray<{ content: string }> },
	): Promise<{ content: Array<{ type: string; text: string }> }> => {
		const userMessage = context.messages[0]?.content ?? ""
		calls.push({ systemPrompt: context.systemPrompt, userMessage })
		const packet = parsePacket(userMessage)
		const chapter = typeof packet.chapter === "number" ? packet.chapter : 0
		return { content: [{ type: "text", text: respond(packet, chapter) }] }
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
	tmpDir = join(tmpdir(), `beats-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "A rogue archivist on a frozen coast.", "utf8")
	writeOutline()
	writeBible()
	dbPath = join(tmpDir, "corpus.db")
	seedDb()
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

describe("runNovelBeats", () => {
	it("runs one LLM call and gates chapter-0001.md", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelBeats(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(1)
		expect(result.novelRepo).toBe(tmpDir)
		expect(result.language).toBe("en")
		expect(result.status).toBe("approved")
		expect(result.artifacts.map((a) => a.outcome)).toEqual(["approved-as-stated"])
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("beats", "en"))
		expect(session.calls[0]?.userMessage).toContain("Working language: en")
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect(packet.stage).toBe("beats")
		expect(packet.chapter).toBe(1)
		const structure = packet.structure as Record<string, unknown>
		expect(structure.id).toBe("sl-en-1")
		expect(structure.content).toBe("Hero's journey structure content.")
		const refs = packet.wikiReferences as { candidates: Array<{ table: string; id: string }> }
		expect(refs.candidates.map((c) => c.id)).toEqual(["sl-en-1", "st-1", "st-2"])
		expect(String(packet.outline)).toContain("A rogue archivist opens the seal.")
		expect(String(packet.storyLines)).toContain("sara-investigation")
		expect(String(packet.bibleSummary)).toContain("Frozen coast")
		expect(String(packet.bibleSummary)).toContain("sara")

		const beatPath = join(tmpDir, "story", "beats", "chapter-0001.md")
		const draftPath = `${beatPath}.draft`
		expect(existsSync(beatPath)).toBe(true)
		expect(existsSync(draftPath)).toBe(false)
		expect(editor.opened).toEqual([draftPath])

		const beat = parseFrontmatter(readFileSync(beatPath, "utf8"))
		expect(beat.frontmatter.chapter).toBe(1)
		expect(beat.frontmatter.template_refs).toEqual([
			{ table: "story_lines", id: "sl-en-1", how_used: "beat skeleton" },
			{ table: "scene_templates", id: "st-1", how_used: "scene skeleton" },
		])
		expect(beat.body).toContain("# Chapter 1 Beat Sheet — Title 1")
		expect(beat.body).toContain("**Objective:** Objective 1")
		expect(beat.body).toContain("**Conflict:** Conflict 1")
		expect(beat.body).toContain("**Cast:** sara")
		expect(beat.body).toContain("**Story lines:** sara-investigation")
		expect(beat.body).toContain("## Beats")
		expect(beat.body).toContain("1. Open the seal")
		expect(beat.body).toContain("2. Confront the council")
		expect(beat.body).toContain("## Foreshadowing")
		expect(beat.body).toContain("**Plant:** A cracked key")
		expect(beat.body).toContain("**Payoff:** (none)")
	})

	it("chapters: 2 writes chapter-0001 and chapter-0002 with two LLM calls", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelBeats(session.ctx, {
			injection: editor.injection,
			language: "en",
			chapters: 2,
		})

		expect(session.calls).toHaveLength(2)
		expect(result.status).toBe("approved")
		expect(result.artifacts).toHaveLength(2)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0001.md"))).toBe(true)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0002.md"))).toBe(true)
		expect(parsePacket(session.calls[0]?.userMessage ?? "").chapter).toBe(1)
		expect(parsePacket(session.calls[1]?.userMessage ?? "").chapter).toBe(2)
	})

	it("chapter: 3 writes chapter-0003 only", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelBeats(session.ctx, {
			injection: editor.injection,
			language: "en",
			chapter: 3,
		})

		expect(session.calls).toHaveLength(1)
		expect(result.status).toBe("approved")
		expect(parsePacket(session.calls[0]?.userMessage ?? "").chapter).toBe(3)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0001.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0003.md"))).toBe(true)
	})

	it("throws before any LLM call when the outline is missing", async () => {
		rmSync(join(tmpDir, "story", "outline.md"))
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/story\/outline\.md missing/)
		expect(session.calls).toHaveLength(0)
	})

	it("throws before any LLM call when outline.md.draft is pending", async () => {
		writeFileSync(join(tmpDir, "story", "outline.md.draft"), "pending", "utf8")
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/story\/outline\.md\.draft pending/)
		expect(session.calls).toHaveLength(0)
	})

	it("rejects invalid chapter numbers before any LLM call", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en", chapter: 0 }),
		).rejects.toThrow(/invalid LLM output/i)
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en", chapters: 9 }),
		).rejects.toThrow(/invalid LLM output/i)
		expect(session.calls).toHaveLength(0)
	})

	it("rejects a chapter mismatch as invalid output", async () => {
		const session = makeSession((packet) => {
			const structure = packet.structure as { id: string }
			return beatsYaml(9, structure.id)
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects empty beats as invalid output", async () => {
		const session = makeSession((packet, chapter) => {
			const structure = packet.structure as { id: string }
			return beatsYaml(chapter, structure.id, { beats: [] })
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects malformed foreshadowing as invalid output", async () => {
		const session = makeSession((packet, chapter) => {
			const structure = packet.structure as { id: string }
			return beatsYaml(chapter, structure.id, { foreshadowing: '  foreshadowing: "bad"' })
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects missing template_refs with a template_refs error", async () => {
		const session = makeSession((packet, chapter) => {
			const structure = packet.structure as { id: string }
			return beatsYaml(chapter, structure.id).replace(/ {2}template_refs:[\s\S]*?```/, "```")
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/template_refs/i)
	})

	it("rejects template_refs outside the candidate set", async () => {
		const session = makeSession((_packet, chapter) => beatsYaml(chapter, "sl-not-a-candidate"))
		const editor = makeEditorInjection()
		await expect(
			runNovelBeats(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/template_refs/i)
	})

	it("stops on rollback at chapter 1 without writing finals or calling chapter 2", async () => {
		const session = makeSession()
		const editor = makeEditorInjection({ reject: () => true })
		const result = await runNovelBeats(session.ctx, {
			injection: editor.injection,
			language: "en",
			chapters: 2,
		})

		expect(result.status).toBe("rolled-back")
		expect(result.artifacts).toHaveLength(1)
		expect(result.artifacts[0]?.outcome).toBe("rolled-back")
		expect(session.calls).toHaveLength(1)
		expect(editor.opened).toEqual([join(tmpDir, "story", "beats", "chapter-0001.md.draft")])
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0001.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0001.md.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0002.md"))).toBe(false)
	})

	it("writes Chinese labels when language is zh", async () => {
		const session = makeSession((packet, chapter) => {
			const structure = packet.structure as { id: string }
			return beatsYaml(chapter, structure.id)
		})
		const editor = makeEditorInjection()
		await runNovelBeats(session.ctx, {
			injection: editor.injection,
			language: "zh",
		})
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("beats", "zh"))
		const content = readFileSync(join(tmpDir, "story", "beats", "chapter-0001.md"), "utf8")
		expect(content).toContain("# 第 1 章拍表 —— Title 1")
		expect(content).toContain("目标")
		expect(content).toContain("冲突")
		expect(content).toContain("出场人物")
		expect(content).toContain("承接故事线")
		expect(content).toContain("## 节拍")
		expect(content).toContain("## 埋点与回收")
		expect(content).toContain("（无）")
	})

	it("routes build_beats through the route table to the beats primary", () => {
		const table = loadRouteTable(resolve(process.cwd(), "config/route.yaml"))
		const route = table.routes.find((r) => r.intent === "build_beats")
		expect(route?.agents.primary).toBe("beats")
		expect(route?.agents.support).toContain("wiki_search")
		expect(route?.triggers.keywords).toEqual(["beat sheet", "chapter beats"])
		expect(route?.triggers.keywords).not.toContain("outline")
		expect(route?.triggers.keywords).not.toContain("beats")
		expect(route?.priority).toBe(98)
	})
})
