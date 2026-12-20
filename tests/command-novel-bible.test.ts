/**
 * Tests for the `/novel bible` command handler
 * (extensions/commands/novel-bible.ts). The editor is injected — no
 * real subprocess is spawned.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handleNovelBible, parseBibleArgs } from "../extensions/commands/novel-bible.ts"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

const WORLD_YAML = `\`\`\`yaml
world:
  markdown: |
    # World
    Frozen coast.
  truths:
    - "The sea freezes in winter."
  template_refs:
    - table: scene_templates
      id: st-world
      how_used: "Physical setting"
\`\`\``

let tmpDir = ""

type Notification = { msg: string; kind: string }

function seedCorpus(): void {
	const dbPath = join(tmpDir, "corpus.db")
	const db = new DatabaseSync(dbPath)
	db.exec(`
		CREATE TABLE scene_templates (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			scene_summaries TEXT,
			scene_synopses TEXT,
			language_code TEXT
		);
	`)
	db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	).run("st-world", "南极", "Ice fields and long night.", "", "zh")
	db.close()
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(
		join(tmpDir, ".pi", "settings.json"),
		JSON.stringify({ wikiDbPath: dbPath }),
		"utf8",
	)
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

function makeCtx(responses: Readonly<Record<string, string>>): {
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
		const stage = typeof packet.stage === "string" ? packet.stage : ""
		return { content: [{ type: "text", text: responses[stage] ?? "" }] }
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
	tmpDir = join(tmpdir(), `cmd-bible-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "A rogue archivist on a frozen coast.", "utf8")
	mkdirSync(join(tmpDir, "world"), { recursive: true })
	writeFileSync(
		join(tmpDir, "world", "politics.md"),
		`---\ntruths:\n  - "Preexisting truth."\n---\n\n# Politics\n`,
		"utf8",
	)
	seedCorpus()
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("parseBibleArgs", () => {
	it("defaults to all three stages in canonical order", () => {
		expect(parseBibleArgs("")).toEqual({ stages: ["world", "politics", "characters"] })
	})

	it("handles a single stage flag", () => {
		expect(parseBibleArgs("--characters")).toEqual({ stages: ["characters"] })
	})

	it("unions stage flags in canonical order", () => {
		expect(parseBibleArgs("--characters --world --politics")).toEqual({
			stages: ["world", "politics", "characters"],
		})
		expect(parseBibleArgs("--politics --world")).toEqual({ stages: ["world", "politics"] })
	})

	it("parses --lang=en|zh", () => {
		expect(parseBibleArgs("--lang=zh")).toEqual({
			stages: ["world", "politics", "characters"],
			language: "zh",
		})
		expect(parseBibleArgs("--characters --lang=en")).toEqual({
			stages: ["characters"],
			language: "en",
		})
	})
})

describe("handleNovelBible", () => {
	it("notifies artifact paths, approval outcomes, and world-truth outcome", async () => {
		const { ctx } = makeCtx({ world: WORLD_YAML })
		await handleNovelBible(ctx, makeEditorInjection(), { stages: ["world"], language: "en" })

		const worldPath = join(tmpDir, "world", "world.md")
		const truthPath = join(tmpDir, "state", "world-truth.yaml")
		expect(existsSync(worldPath)).toBe(true)
		expect(existsSync(truthPath)).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(worldPath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(truthPath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
		expect(ctx._$notifications.some((n) => n.kind === "error")).toBe(false)
	})

	it("warns that the run stopped after a rollback", async () => {
		const { ctx } = makeCtx({ world: WORLD_YAML })
		const editor = makeEditorInjection({ reject: () => true })
		await handleNovelBible(ctx, editor, { stages: ["world"], language: "en" })

		expect(
			ctx._$notifications.some((n) => n.msg.includes("rolled-back") && n.msg.includes("world.md")),
		).toBe(true)
		expect(ctx._$notifications.some((n) => n.kind === "warning" && n.msg.includes("stopped"))).toBe(
			true,
		)
		expect(existsSync(join(tmpDir, "world", "world.md"))).toBe(false)
	})

	it("notifies an error instead of throwing when the premise is missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const { ctx, calls } = makeCtx({ world: WORLD_YAML })
		await expect(
			handleNovelBible(ctx, makeEditorInjection(), { stages: ["world"], language: "en" }),
		).resolves.toBeUndefined()

		const error = ctx._$notifications.find((n) => n.kind === "error")
		expect(error?.msg).toMatch(/premise/i)
		expect(calls.count).toBe(0)
	})
})
