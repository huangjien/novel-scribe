/**
 * Tests for the `/novel outline` command handler
 * (extensions/commands/novel-outline.ts). The editor is injected — no
 * real subprocess is spawned.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handleNovelOutline, parseOutlineArgs } from "../extensions/commands/novel-outline.ts"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""

type Notification = { msg: string; kind: string }

function seedCorpus(options: { prompts?: boolean } = {}): void {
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
	`)
	db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	).run("sl-en-1", "Hero's Journey", "en", "Hero's journey structure content.", "en")
	if (options.prompts) {
		db.exec(`
			CREATE TABLE prompts (
				id TEXT PRIMARY KEY,
				user_id TEXT,
				prompt_key TEXT NOT NULL,
				language TEXT NOT NULL,
				content TEXT NOT NULL,
				is_public INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				source TEXT NOT NULL DEFAULT 'supabase'
			);
		`)
		db.prepare(
			`INSERT INTO prompts (id, user_id, prompt_key, language, content, is_public, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
		).run(
			"p-en",
			"user-1",
			"system.snowflake_page",
			"en",
			"EN snowflake prompt",
			"2026-01-01T00:00:00Z",
			"2026-01-01T00:00:00Z",
		)
	}
	db.close()
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(
		join(tmpDir, ".pi", "settings.json"),
		JSON.stringify({ wikiDbPath: dbPath }),
		"utf8",
	)
}

function writeBible(): void {
	mkdirSync(join(tmpDir, "world"), { recursive: true })
	writeFileSync(join(tmpDir, "world", "world.md"), "# World\nFrozen coast.\n", "utf8")
	writeFileSync(join(tmpDir, "world", "politics.md"), "# Politics\nA council.\n", "utf8")
	mkdirSync(join(tmpDir, "characters", "sara"), { recursive: true })
	writeFileSync(join(tmpDir, "characters", "sara", "profile.yaml"), "id: sara\n", "utf8")
}

function outlineResponse(structureId: string): string {
	return `\`\`\`yaml
outline:
  paragraphs:
    - id: p1
      summary: "Summary 1"
      characters: ["sara"]
      goal: "Goal 1"
      conflict_role: "Conflict 1"
      arc_direction: "Arc 1"
    - id: p2
      summary: "Summary 2"
      characters: ["sara"]
      goal: "Goal 2"
      conflict_role: "Conflict 2"
      arc_direction: "Arc 2"
    - id: p3
      summary: "Summary 3"
      characters: ["sara"]
      goal: "Goal 3"
      conflict_role: "Conflict 3"
      arc_direction: "Arc 3"
  story_lines:
    - id: sara-investigation
      kind: bright
      objective: "Find the seal"
      current_state: "Accepted"
  template_refs:
    - table: story_lines
      id: "${structureId}"
      how_used: "Selected structure"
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
		const structure = packet.structure as { id?: unknown } | undefined
		const structureId = typeof structure?.id === "string" ? structure.id : ""
		return { content: [{ type: "text", text: outlineResponse(structureId) }] }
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
	tmpDir = join(tmpdir(), `cmd-outline-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "A rogue archivist on a frozen coast.", "utf8")
	writeBible()
	seedCorpus()
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("parseOutlineArgs", () => {
	it("defaults to an empty object", () => {
		expect(parseOutlineArgs("")).toEqual({})
	})

	it("parses --structure with a space and with =", () => {
		expect(parseOutlineArgs("--structure sl-1")).toEqual({ structure: "sl-1" })
		expect(parseOutlineArgs("--structure=sl-2")).toEqual({ structure: "sl-2" })
	})

	it("parses --premise quoted with double or single quotes, or with =", () => {
		expect(parseOutlineArgs('--premise "A frozen coast."')).toEqual({
			premise: "A frozen coast.",
		})
		expect(parseOutlineArgs("--premise 'A frozen coast.'")).toEqual({
			premise: "A frozen coast.",
		})
		expect(parseOutlineArgs('--premise="A frozen coast"')).toEqual({
			premise: "A frozen coast",
		})
		expect(parseOutlineArgs("--premise=Frozen")).toEqual({
			premise: "Frozen",
		})
	})

	it("parses --lang=en|zh and ignores unknown tokens", () => {
		expect(parseOutlineArgs("--lang=zh")).toEqual({ language: "zh" })
		expect(parseOutlineArgs("--lang=en --bogus foo")).toEqual({ language: "en" })
		expect(parseOutlineArgs('--structure sl-1 --premise "Two words" --lang=zh --unknown')).toEqual({
			structure: "sl-1",
			premise: "Two words",
			language: "zh",
		})
	})
})

describe("handleNovelOutline", () => {
	it("notifies the structure, artifact outcomes, and wst warnings", async () => {
		const { ctx } = makeCtx()
		await handleNovelOutline(ctx, makeEditorInjection(), { language: "en" })

		const outlinePath = join(tmpDir, "story", "outline.md")
		const storyLinesPath = join(tmpDir, "story", "story-lines.yaml")
		expect(existsSync(outlinePath)).toBe(true)
		expect(existsSync(storyLinesPath)).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes("Structure selected") && n.msg.includes("sl-en-1"),
			),
		).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(outlinePath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(storyLinesPath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.kind === "warning" && n.msg.includes("system.snowflake_page"),
			),
		).toBe(true)
		expect(ctx._$notifications.some((n) => n.kind === "error")).toBe(false)
	})

	it("warns that the run stopped after a rollback", async () => {
		const { ctx } = makeCtx()
		await handleNovelOutline(ctx, makeEditorInjection({ reject: () => true }), {
			language: "en",
		})

		expect(
			ctx._$notifications.some((n) => n.kind === "warning" && n.msg.includes("rolled-back")),
		).toBe(true)
		expect(existsSync(join(tmpDir, "story", "outline.md"))).toBe(false)
	})

	it("notifies an error instead of throwing when the premise is missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const { ctx, calls } = makeCtx()
		await expect(
			handleNovelOutline(ctx, makeEditorInjection(), { language: "en" }),
		).resolves.toBeUndefined()

		const error = ctx._$notifications.find((n) => n.kind === "error")
		expect(error?.msg).toMatch(/premise/i)
		expect(calls.count).toBe(0)
	})

	it("notifies an error instead of throwing when the bible prerequisite is missing", async () => {
		rmSync(join(tmpDir, "world", "world.md"))
		const { ctx, calls } = makeCtx()
		await expect(
			handleNovelOutline(ctx, makeEditorInjection(), { language: "en" }),
		).resolves.toBeUndefined()

		const error = ctx._$notifications.find((n) => n.kind === "error")
		expect(error?.msg).toMatch(/world\/world\.md/)
		expect(calls.count).toBe(0)
	})
})
