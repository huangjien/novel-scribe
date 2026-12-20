/**
 * Tests for the story-bible stage runner (extensions/stages/bible.ts).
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
import { loadRouteTable } from "../extensions/orchestrator/route.ts"
import { runNovelBible } from "../extensions/stages/bible.ts"
import { _resetWikiDbCache, DatabaseSync, openWikiDb } from "../extensions/wiki/db.ts"
import { parseFrontmatter } from "../extensions/workflow/status.ts"

const WORLD_YAML = `\`\`\`yaml
world:
  markdown: |
    # World
    Frozen coast.
  truths:
    - "The sea freezes in winter."
    - "Shared truth."
  template_refs:
    - table: scene_templates
      id: st-world
      how_used: "Physical setting"
\`\`\``

const POLITICS_YAML = `\`\`\`yaml
politics:
  markdown: |
    # Politics
    A council rules the coast.
  truths:
    - "Shared truth."
    - "The council rules by decree."
  template_refs:
    - table: scene_templates
      id: st-pol
      how_used: "Power struggle"
\`\`\``

const CHARACTERS_YAML = `\`\`\`yaml
characters:
  - id: sara
    profile:
      name: Sara
      pronouns: she/her
      role: protagonist
      voice: "Dry, precise."
    arc:
      stage: act-1
      current: start
      start: "Guarded archivist"
      beats:
        - "Accepts the commission"
        - "Breaks the seal"
      end: "Trusts a witness"
    template_refs:
      - table: character_templates
        id: ct-sara
        how_used: "Protagonist archetype"
\`\`\``

const STANDARD_RESPONSES: Readonly<Record<string, string>> = {
	world: WORLD_YAML,
	politics: POLITICS_YAML,
	characters: CHARACTERS_YAML,
}

let tmpDir = ""
let dbPath = ""

function seedDb(path: string): void {
	const db = new DatabaseSync(path)
	db.exec(`
		CREATE TABLE scene_templates (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			scene_summaries TEXT,
			scene_synopses TEXT,
			language_code TEXT
		);
		CREATE TABLE character_templates (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			character_summaries TEXT,
			character_synopses TEXT,
			language_code TEXT
		);
	`)
	db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	).run("st-world", "南极", "Ice fields and long night.", "", "zh")
	db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	).run("st-pol", "王安石变法", "Reform against entrenched interests.", "", "zh")
	db.prepare(
		"INSERT INTO character_templates (id, title, character_summaries, character_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	).run("ct-sara", "韩信", "Archetype summary.", "", "en")
	db.close()
}

interface RecordedCall {
	readonly systemPrompt: string
	readonly userMessage: string
}

function makeSession(responses: Readonly<Record<string, string>>): {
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
		const stage = typeof packet.stage === "string" ? packet.stage : ""
		const text = responses[stage] ?? ""
		return { content: [{ type: "text", text }] }
	}
	const ctx = {
		cwd: tmpDir,
		model: { id: "fake-model" },
		modelRegistry: { complete },
		ui: { notify: () => {}, setWidget: () => {} },
	} as unknown as ExtensionContext
	return { ctx, calls }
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

function draftPaths(): Record<string, string> {
	return {
		world: join(tmpDir, "world", "world.md.draft"),
		politics: join(tmpDir, "world", "politics.md.draft"),
		profile: join(tmpDir, "characters", "sara", "profile.yaml.draft"),
		arc: join(tmpDir, "characters", "sara", "arc.yaml.draft"),
		worldTruth: join(tmpDir, "state", "world-truth.yaml.draft"),
	}
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `bible-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "A rogue archivist on a frozen coast.", "utf8")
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

describe("runNovelBible", () => {
	it("runs world, politics, and characters and writes all gated artifacts", async () => {
		const session = makeSession(STANDARD_RESPONSES)
		const editor = makeEditorInjection()
		const result = await runNovelBible(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(3)
		expect(result.novelRepo).toBe(tmpDir)
		expect(result.language).toBe("en")
		expect(result.stages.map((stage) => stage.stage)).toEqual(["world", "politics", "characters"])
		expect(result.stages.every((stage) => stage.status === "approved")).toBe(true)
		expect(result.worldTruth?.outcome).toBe("approved-as-stated")

		const drafts = draftPaths()
		const worldPath = join(tmpDir, "world", "world.md")
		const politicsPath = join(tmpDir, "world", "politics.md")
		const profilePath = join(tmpDir, "characters", "sara", "profile.yaml")
		const arcPath = join(tmpDir, "characters", "sara", "arc.yaml")
		const truthPath = join(tmpDir, "state", "world-truth.yaml")

		for (const finalPath of [worldPath, politicsPath, profilePath, arcPath, truthPath]) {
			expect(existsSync(finalPath), `missing final ${finalPath}`).toBe(true)
		}
		for (const draftPath of Object.values(drafts)) {
			expect(existsSync(draftPath), `draft left behind ${draftPath}`).toBe(false)
		}
		expect(editor.opened).toEqual([
			drafts.world,
			drafts.politics,
			drafts.profile,
			drafts.arc,
			drafts.worldTruth,
		])

		const world = parseFrontmatter(readFileSync(worldPath, "utf8"))
		expect(world.frontmatter.truths).toEqual(["The sea freezes in winter.", "Shared truth."])
		expect(world.frontmatter.template_refs).toEqual([
			{ table: "scene_templates", id: "st-world", how_used: "Physical setting" },
		])
		expect(world.body).toContain("Frozen coast.")

		const politics = parseFrontmatter(readFileSync(politicsPath, "utf8"))
		expect(politics.frontmatter.truths).toEqual(["Shared truth.", "The council rules by decree."])
		expect(politics.frontmatter.template_refs).toEqual([
			{ table: "scene_templates", id: "st-pol", how_used: "Power struggle" },
		])

		const profile = yaml.load(readFileSync(profilePath, "utf8")) as Record<string, unknown>
		expect(profile.id).toBe("sara")
		expect(profile.name).toBe("Sara")
		expect(profile.role).toBe("protagonist")
		const profileRefs = profile.template_refs as Record<string, unknown>[]
		expect(profileRefs[0]).toMatchObject({
			table: "character_templates",
			id: "ct-sara",
			how_used: "Protagonist archetype",
		})

		const arc = yaml.load(readFileSync(arcPath, "utf8")) as Record<string, unknown>
		expect(arc.character_id).toBe("sara")
		expect(arc.stage).toBe("act-1")
		expect(arc.current).toBe("start")
		expect(arc.start).toBe("Guarded archivist")
		expect(arc.beats).toEqual(["Accepts the commission", "Breaks the seal"])
		expect(arc.end).toBe("Trusts a witness")
		expect((arc.template_refs as Record<string, unknown>[])[0]).toMatchObject({
			table: "character_templates",
			id: "ct-sara",
			how_used: "Protagonist archetype",
		})

		// Traceability: the cited character template id exists in the DB.
		const citedId = String(profileRefs[0]?.id)
		const db = openWikiDb(dbPath)
		const row = db.prepare("SELECT id FROM character_templates WHERE id = ?").get(citedId) as
			| { id?: unknown }
			| undefined
		expect(row?.id).toBe(citedId)

		const worldTruth = yaml.load(readFileSync(truthPath, "utf8")) as Record<string, unknown>
		expect(worldTruth.truths).toEqual([
			"The sea freezes in winter.",
			"Shared truth.",
			"The council rules by decree.",
		])
		expect("template_refs" in worldTruth).toBe(false)
		expect(result.worldTruth?.artifact).toBe(truthPath)

		// Request packets: working language + system prompt + characters excerpts.
		expect(session.calls[0]?.systemPrompt).toContain("## Identity")
		expect(session.calls[0]?.userMessage).toContain("Working language: en")
		const charactersMessage = session.calls[2]?.userMessage ?? ""
		expect(charactersMessage).toContain('"stage": "characters"')
		expect(charactersMessage).toContain('"world":')
		expect(charactersMessage).toContain('"politics":')
	})

	it("supports a characters-only run without world or politics", async () => {
		const session = makeSession(STANDARD_RESPONSES)
		const editor = makeEditorInjection()
		const result = await runNovelBible(session.ctx, {
			stages: ["characters"],
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(1)
		expect(result.stages).toHaveLength(1)
		expect(result.stages[0]?.stage).toBe("characters")
		expect(result.stages[0]?.artifacts).toHaveLength(2)
		expect(result.worldTruth).toBeNull()
		expect(existsSync(join(tmpDir, "characters", "sara", "profile.yaml"))).toBe(true)
		expect(existsSync(join(tmpDir, "characters", "sara", "arc.yaml"))).toBe(true)
		expect(existsSync(join(tmpDir, "world", "world.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "world", "politics.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "state", "world-truth.yaml.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "state", "world-truth.yaml"))).toBe(false)
	})

	it("throws a premise error when story/premise.md is missing", async () => {
		rmSync(join(tmpDir, "story", "premise.md"))
		const session = makeSession(STANDARD_RESPONSES)
		const editor = makeEditorInjection()
		await expect(
			runNovelBible(session.ctx, { injection: editor.injection, language: "en" }),
		).rejects.toThrow(/premise/i)
		expect(session.calls).toHaveLength(0)
	})

	it("deletes the draft, stops remaining stages, and creates no final on rollback", async () => {
		const session = makeSession(STANDARD_RESPONSES)
		const editor = makeEditorInjection({ reject: () => true })
		const result = await runNovelBible(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(1)
		expect(result.stages).toHaveLength(1)
		expect(result.stages[0]?.status).toBe("rolled-back")
		expect(result.stages[0]?.artifacts[0]?.outcome).toBe("rolled-back")
		expect(result.worldTruth).toBeNull()
		expect(existsSync(join(tmpDir, "world", "world.md.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "world", "world.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "world", "politics.md"))).toBe(false)
		expect(editor.opened).toEqual([draftPaths().world])
	})

	it("rejects output without template_refs", async () => {
		const session = makeSession({
			world: `\`\`\`yaml
world:
  markdown: "Body."
  truths:
    - "A fact."
\`\`\``,
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBible(session.ctx, {
				stages: ["world"],
				injection: editor.injection,
				language: "en",
			}),
		).rejects.toThrow(/template_refs/i)
		expect(existsSync(join(tmpDir, "world", "world.md"))).toBe(false)
		expect(existsSync(join(tmpDir, "world", "world.md.draft"))).toBe(false)
	})

	it("rejects template_refs that are not in the stage candidates", async () => {
		const session = makeSession({
			world: `\`\`\`yaml
world:
  markdown: "Body."
  truths:
    - "A fact."
  template_refs:
    - table: scene_templates
      id: st-not-in-candidates
      how_used: "Invented"
\`\`\``,
		})
		const editor = makeEditorInjection()
		await expect(
			runNovelBible(session.ctx, {
				stages: ["world"],
				injection: editor.injection,
				language: "en",
			}),
		).rejects.toThrow(/template_refs/i)
	})

	it("rejects output with no yaml block as invalid output", async () => {
		const session = makeSession({ world: "plain prose, no yaml" })
		const editor = makeEditorInjection()
		await expect(
			runNovelBible(session.ctx, {
				stages: ["world"],
				injection: editor.injection,
				language: "en",
			}),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("routes build_bible through the route table to the bible primary", () => {
		const table = loadRouteTable(resolve(process.cwd(), "config/route.yaml"))
		const route = table.routes.find((r) => r.intent === "build_bible")
		expect(route?.agents.primary).toBe("bible")
		expect(route?.agents.support).toContain("wiki_search")
	})

	it("rolls back only world-truth while keeping finalized world and politics", async () => {
		const session = makeSession(STANDARD_RESPONSES)
		const editor = makeEditorInjection({
			reject: (path) => path.endsWith("world-truth.yaml.draft"),
		})
		const result = await runNovelBible(session.ctx, {
			injection: editor.injection,
			language: "en",
		})

		expect(session.calls).toHaveLength(3)
		expect(result.stages.every((stage) => stage.status === "approved")).toBe(true)
		expect(result.worldTruth?.outcome).toBe("rolled-back")
		expect(existsSync(join(tmpDir, "world", "world.md"))).toBe(true)
		expect(existsSync(join(tmpDir, "world", "politics.md"))).toBe(true)
		expect(existsSync(join(tmpDir, "characters", "sara", "profile.yaml"))).toBe(true)
		expect(existsSync(join(tmpDir, "characters", "sara", "arc.yaml"))).toBe(true)
		expect(existsSync(join(tmpDir, "state", "world-truth.yaml.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "state", "world-truth.yaml"))).toBe(false)
	})
})
