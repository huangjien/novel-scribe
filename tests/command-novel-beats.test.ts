/**
 * Tests for the `/novel beats` command handler
 * (extensions/commands/novel-beats.ts). The editor is injected — no
 * real subprocess is spawned.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handleNovelBeats, parseBeatsArgs } from "../extensions/commands/novel-beats.ts"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""

type Notification = { msg: string; kind: string }

function seedCorpus(): void {
	const dbPath = join(tmpDir, "corpus.db")
	const db = new DatabaseSync(dbPath)
	db.exec(`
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
	`)
	db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	).run("sl-en-1", "Hero's Journey", "en", "Hero's journey structure content.", "en")
	db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	).run("st-1", "Scene One", "A quiet harbour scene.", "", "en")
	db.close()
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(
		join(tmpDir, ".pi", "settings.json"),
		JSON.stringify({ wikiDbPath: dbPath }),
		"utf8",
	)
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
		].join("\n"),
		"utf8",
	)
}

function beatsResponse(chapter: number, structureId: string): string {
	return `\`\`\`yaml
chapter_beat:
  chapter: ${chapter}
  title: "Title ${chapter}"
  objective: "Objective"
  conflict: "Conflict"
  cast: ["sara"]
  story_lines: ["sara-investigation"]
  beats:
    - "Open the seal"
  foreshadowing:
    plant: []
    payoff: []
  template_refs:
    - { table: story_lines, id: "${structureId}", how_used: "beat skeleton" }
\`\`\``
}

function makeEditorInjection(
	options: { reject?: (path: string) => boolean } = {},
): EditorInjection {
	const counts = new Map<string, number>()
	return {
		spawn: ((_command: string, args: readonly string[]) => {
			void args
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
}

function makeCtx(): {
	ctx: ExtensionCommandContext & { _$notifications: Notification[] }
	calls: { count: number }
} {
	const notifications: Notification[] = []
	const calls = { count: 0 }
	const complete = async (
		_model: unknown,
		context: { messages: ReadonlyArray<{ content: string }> },
	): Promise<{ content: Array<{ type: string; text: string }> }> => {
		calls.count++
		const message = context.messages[0]?.content ?? ""
		const match = /```json\n([\s\S]*?)\n```/.exec(message)
		const packet = match?.[1]
			? (JSON.parse(match[1]) as Record<string, unknown>)
			: ({} as Record<string, unknown>)
		const chapter = typeof packet.chapter === "number" ? packet.chapter : 1
		const structure = packet.structure as { id?: unknown } | undefined
		const structureId = typeof structure?.id === "string" ? structure.id : ""
		return { content: [{ type: "text", text: beatsResponse(chapter, structureId) }] }
	}
	const ctx = {
		cwd: tmpDir,
		model: { id: "fake-model" },
		modelRegistry: { complete },
		ui: { notify: (msg: string, kind = "info") => notifications.push({ msg, kind }) },
		_$notifications: notifications,
	} as unknown as ExtensionCommandContext & { _$notifications: Notification[] }
	return { ctx, calls }
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `cmd-beats-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	writeOutline()
	seedCorpus()
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("parseBeatsArgs", () => {
	it("defaults to an empty object", () => {
		expect(parseBeatsArgs("")).toEqual({})
	})

	it("parses --chapter and --chapters with space or equals", () => {
		expect(parseBeatsArgs("--chapter 3")).toEqual({ chapter: 3 })
		expect(parseBeatsArgs("--chapter=4")).toEqual({ chapter: 4 })
		expect(parseBeatsArgs("--chapters 2")).toEqual({ chapters: 2 })
		expect(parseBeatsArgs("--chapters=5")).toEqual({ chapters: 5 })
	})

	it("parses --lang and ignores invalid numeric values and unknown tokens", () => {
		expect(parseBeatsArgs("--lang=zh")).toEqual({ language: "zh" })
		expect(parseBeatsArgs("--chapter 0 --chapters nope --bogus foo")).toEqual({})
		expect(parseBeatsArgs("--chapter=-1 --chapters=2.5 --lang=en")).toEqual({ language: "en" })
		expect(parseBeatsArgs("--chapter 2 --chapters=3 --lang=zh")).toEqual({
			chapter: 2,
			chapters: 3,
			language: "zh",
		})
	})
})

describe("handleNovelBeats", () => {
	it("notifies artifact outcomes on approval", async () => {
		const { ctx } = makeCtx()
		await handleNovelBeats(ctx, makeEditorInjection(), { language: "en" })

		const beatPath = join(tmpDir, "story", "beats", "chapter-0001.md")
		expect(existsSync(beatPath)).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(beatPath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
		expect(ctx._$notifications.some((n) => n.kind === "error")).toBe(false)
	})

	it("warns that the run stopped after a rollback", async () => {
		const { ctx } = makeCtx()
		await handleNovelBeats(ctx, makeEditorInjection({ reject: () => true }), {
			language: "en",
		})

		expect(
			ctx._$notifications.some((n) => n.kind === "warning" && n.msg.includes("rolled-back")),
		).toBe(true)
		expect(existsSync(join(tmpDir, "story", "beats", "chapter-0001.md"))).toBe(false)
	})

	it("notifies an error instead of throwing when the outline is missing", async () => {
		rmSync(join(tmpDir, "story", "outline.md"))
		const { ctx, calls } = makeCtx()
		await expect(
			handleNovelBeats(ctx, makeEditorInjection(), { language: "en" }),
		).resolves.toBeUndefined()

		const error = ctx._$notifications.find((n) => n.kind === "error")
		expect(error?.msg).toMatch(/story\/outline\.md missing/)
		expect(calls.count).toBe(0)
	})
})
