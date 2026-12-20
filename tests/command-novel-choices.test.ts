/**
 * Tests for the `/novel choices` command handler
 * (extensions/commands/novel-choices.ts). The editor is injected — no
 * real subprocess is spawned.
 */

import { EventEmitter } from "node:events"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handleNovelChoices, parseChoicesArgs } from "../extensions/commands/novel-choices.ts"
import type { EditorInjection, SpawnFn, StatFn } from "../extensions/editor/open.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""

type Notification = { msg: string; kind: string }

function seedCorpus(): void {
	const dbPath = join(tmpDir, "corpus.db")
	const db = new DatabaseSync(dbPath)
	db.exec(`
		CREATE TABLE writing_patterns (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			description TEXT,
			content TEXT,
			usage_rules TEXT,
			language TEXT
		);
		CREATE TABLE story_lines (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			description TEXT,
			content TEXT,
			language TEXT
		);
	`)
	db.prepare(
		"INSERT INTO writing_patterns (id, title, description, content, usage_rules, language) VALUES (?, ?, ?, ?, ?, ?)",
	).run("wp-zh-1", "慢热复仇", "慢热复仇套路描述", "", '{"genre":["fantasy"]}', "zh")
	db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	).run("sl-zh-1", "三幕式", "zh", "中文三幕式结构内容", "zh")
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

function choicesResponse(packet: Record<string, unknown>): string {
	const stage = typeof packet.stage === "string" ? packet.stage : "choices"
	const refs = packet.wikiReferences as
		| { candidates?: Array<{ table: string; id: string }> }
		| undefined
	const candidate = refs?.candidates?.[0] ?? { table: "story_lines", id: "sl-zh-1" }
	const item = {
		id: `${stage}-choice`,
		title: `${stage} title`,
		template_ref: { table: candidate.table, id: candidate.id, how_used: `grounds ${stage}` },
		chosen: { proposal: "Chosen", why_fits: "Why", risks: "Risks" },
		alternatives: [{ proposal: "Alt", why_fits: "Alt why", risks: "Alt risks" }],
		rationale: "Rationale",
	}
	const body = yaml.dump({ choices: [item] }, { lineWidth: -1, noRefs: true })
	return `\`\`\`yaml\n${body}\`\`\``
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
		return { content: [{ type: "text", text: choicesResponse(packet) }] }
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
	tmpDir = join(tmpdir(), `cmd-choices-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "一名档案员追查封印。\n", "utf8")
	seedCorpus()
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("parseChoicesArgs", () => {
	it("defaults to both stages", () => {
		expect(parseChoicesArgs("")).toEqual({ stages: ["tropes", "plot"] })
	})

	it("parses --tropes and --plot in canonical order", () => {
		expect(parseChoicesArgs("--tropes")).toEqual({ stages: ["tropes"] })
		expect(parseChoicesArgs("--plot")).toEqual({ stages: ["plot"] })
		expect(parseChoicesArgs("--plot --tropes")).toEqual({ stages: ["tropes", "plot"] })
	})

	it("parses --genre with space or equals, comma-separated and repeatable", () => {
		expect(parseChoicesArgs("--genre fantasy,revenge")).toEqual({
			stages: ["tropes", "plot"],
			genre: ["fantasy", "revenge"],
		})
		expect(parseChoicesArgs("--genre=fantasy --genre mystery,cozy")).toEqual({
			stages: ["tropes", "plot"],
			genre: ["fantasy", "mystery", "cozy"],
		})
	})

	it("parses --tags with space or equals, comma-separated and repeatable", () => {
		expect(parseChoicesArgs("--tags a,b")).toEqual({
			stages: ["tropes", "plot"],
			tags: ["a", "b"],
		})
		expect(parseChoicesArgs("--tags a,b --tags=c")).toEqual({
			stages: ["tropes", "plot"],
			tags: ["a", "b", "c"],
		})
	})

	it("parses --lang, ignores invalid values and unknown tokens", () => {
		expect(parseChoicesArgs("--lang=zh")).toEqual({
			stages: ["tropes", "plot"],
			language: "zh",
		})
		expect(parseChoicesArgs("--bogus --genre= --lang=fr")).toEqual({
			stages: ["tropes", "plot"],
		})
		expect(parseChoicesArgs("--plot --tags --genre fantasy --lang=en")).toEqual({
			stages: ["plot"],
			genre: ["fantasy"],
			language: "en",
		})
	})

	it("parses a combined invocation", () => {
		expect(parseChoicesArgs("--plot --genre=fantasy,revenge --tags slow-burn --lang=zh")).toEqual({
			stages: ["plot"],
			genre: ["fantasy", "revenge"],
			tags: ["slow-burn"],
			language: "zh",
		})
	})
})

describe("handleNovelChoices", () => {
	it("notifies artifact outcomes on approval", async () => {
		const { ctx, calls } = makeCtx()
		await handleNovelChoices(ctx, makeEditorInjection(), { language: "zh" })

		const tropesPath = join(tmpDir, "story", "choices", "tropes.yaml")
		const plotPath = join(tmpDir, "story", "choices", "plot.yaml")
		expect(existsSync(tropesPath)).toBe(true)
		expect(existsSync(plotPath)).toBe(true)
		for (const path of [tropesPath, plotPath]) {
			expect(
				ctx._$notifications.some(
					(n) => n.msg.includes(path) && n.msg.includes("approved-as-stated"),
				),
			).toBe(true)
		}
		expect(ctx._$notifications.some((n) => n.kind === "error")).toBe(false)
		expect(calls.count).toBe(2)
	})

	it("notifies warnings for the empty en tropes path", async () => {
		const { ctx, calls } = makeCtx()
		await handleNovelChoices(ctx, makeEditorInjection(), {
			language: "en",
			stages: ["tropes"],
		})

		expect(calls.count).toBe(0)
		const warning = ctx._$notifications.find(
			(n) => n.kind === "warning" && n.msg.includes("no candidates for tropes"),
		)
		expect(warning).toBeDefined()
		const tropesPath = join(tmpDir, "story", "choices", "tropes.yaml")
		expect(
			ctx._$notifications.some(
				(n) => n.msg.includes(tropesPath) && n.msg.includes("approved-as-stated"),
			),
		).toBe(true)
	})

	it("warns that the run stopped after a rollback", async () => {
		const { ctx, calls } = makeCtx()
		await handleNovelChoices(ctx, makeEditorInjection({ reject: () => true }), {
			language: "zh",
		})

		expect(
			ctx._$notifications.some((n) => n.kind === "warning" && n.msg.includes("rolled-back")),
		).toBe(true)
		expect(calls.count).toBe(1)
		expect(existsSync(join(tmpDir, "story", "choices", "tropes.yaml"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "choices", "plot.yaml"))).toBe(false)
	})

	it("notifies an error instead of throwing when the premise is missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const { ctx, calls } = makeCtx()
		await expect(
			handleNovelChoices(ctx, makeEditorInjection(), { language: "zh" }),
		).resolves.toBeUndefined()

		const error = ctx._$notifications.find((n) => n.kind === "error")
		expect(error?.msg).toMatch(/premise/i)
		expect(calls.count).toBe(0)
	})
})
