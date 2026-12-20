/**
 * Tests for the choices stage runner (extensions/stages/choices.ts).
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
import { runNovelChoices } from "../extensions/stages/choices.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

const SCHEMA = `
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
`

let tmpDir = ""
let dbPath = ""

function seedDb(): void {
	const db = new DatabaseSync(dbPath)
	db.exec(SCHEMA)
	const insertPattern = db.prepare(
		"INSERT INTO writing_patterns (id, title, description, content, usage_rules, language) VALUES (?, ?, ?, ?, ?, ?)",
	)
	insertPattern.run(
		"wp-zh-1",
		"慢热复仇",
		"慢热复仇套路描述",
		"",
		'{"genre":["fantasy"],"tags":["revenge"]}',
		"zh",
	)
	insertPattern.run(
		"wp-zh-2",
		"悬念反转",
		"悬念反转套路描述",
		"",
		'{"genre":["mystery"],"tags":["twist"]}',
		"zh",
	)
	const insertLine = db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	)
	insertLine.run("sl-en-1", "Three Act", "en", "EN three act structure content", "en")
	insertLine.run("sl-zh-1", "三幕式", "zh", "中文三幕式结构内容", "zh")
	insertLine.run("sl-zh-2", "英雄之旅", "zh", "中文英雄之旅结构内容", "zh")
	db.close()
}

function writeFixtureRepo(): void {
	mkdirSync(join(tmpDir, "story"), { recursive: true })
	writeFileSync(join(tmpDir, "story", "premise.md"), "一名档案员在冰封海岸追查封印。\n", "utf8")
	writeFileSync(
		join(tmpDir, "story", "outline.md"),
		"# 大纲 — 三幕式\n\n档案员打开封印。\n",
		"utf8",
	)
	writeFileSync(
		join(tmpDir, "story", "story-lines.yaml"),
		"lines:\n  - id: sara-investigation\n    active: true\n",
		"utf8",
	)
	mkdirSync(join(tmpDir, "world"), { recursive: true })
	writeFileSync(join(tmpDir, "world", "world.md"), "冰封海岸与漫长黑夜。\n", "utf8")
	writeFileSync(join(tmpDir, "world", "politics.md"), "议会统治海岸。\n", "utf8")
	mkdirSync(join(tmpDir, "characters", "sara"), { recursive: true })
	writeFileSync(
		join(tmpDir, "characters", "sara", "profile.yaml"),
		"id: sara\nname: Sara\n",
		"utf8",
	)
}

interface RecordedCall {
	readonly systemPrompt: string
	readonly userMessage: string
}

interface PacketCandidate {
	readonly table: string
	readonly id: string
}

function validChoicesText(packet: Record<string, unknown>): string {
	const stage = typeof packet.stage === "string" ? packet.stage : "choices"
	const refs = packet.wikiReferences as { candidates?: PacketCandidate[] } | undefined
	const candidates = refs?.candidates ?? []
	const choices = candidates.map((candidate, index) => ({
		id: `${stage}-choice-${index + 1}`,
		title: `${stage} title ${index + 1}`,
		template_ref: {
			table: candidate.table,
			id: candidate.id,
			how_used: `grounds ${stage}`,
		},
		chosen: {
			proposal: `${stage} chosen ${index + 1}`,
			why_fits: `fits ${index + 1}`,
			risks: `risks ${index + 1}`,
		},
		alternatives: [
			{
				proposal: `${stage} alt ${index + 1}`,
				why_fits: `alt fits ${index + 1}`,
				risks: `alt risks ${index + 1}`,
			},
		],
		rationale: `${stage} rationale ${index + 1}`,
	}))
	const body = yaml.dump({ choices }, { lineWidth: -1, noRefs: true })
	return `\`\`\`yaml\n${body}\`\`\``
}

function parsePacket(userMessage: string): Record<string, unknown> {
	const match = /```json\n([\s\S]*?)\n```/.exec(userMessage)
	if (!match?.[1]) throw new Error("packet not found in user message")
	return JSON.parse(match[1]) as Record<string, unknown>
}

function makeSession(respond: (packet: Record<string, unknown>) => string = validChoicesText): {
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
		return { content: [{ type: "text", text: respond(packet) }] }
	}
	const ctx = {
		cwd: tmpDir,
		model: { id: "fake-model" },
		modelRegistry: { complete },
		ui: { notify: () => {}, setWidget: () => {} },
	} as unknown as ExtensionContext
	return { ctx, calls }
}

function makeEditorInjection(
	options: { reject?: (path: string) => boolean; onSpawn?: (path: string) => void } = {},
): { injection: EditorInjection; opened: string[] } {
	const counts = new Map<string, number>()
	const opened: string[] = []
	const injection: EditorInjection = {
		spawn: ((_command: string, args: readonly string[]) => {
			const target = args[args.length - 1] ?? ""
			opened.push(target)
			options.onSpawn?.(target)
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

function singlePlotChoiceText(options: {
	id?: string
	templateRefId?: string | null
	chosen?: Record<string, string>
	alternatives?: Record<string, string>[]
}): string {
	const item: Record<string, unknown> = {
		id: options.id ?? "plot-choice-1",
		title: "Plot title",
		chosen: options.chosen ?? { proposal: "Chosen", why_fits: "Why", risks: "Risks" },
		alternatives: options.alternatives ?? [
			{ proposal: "Alt", why_fits: "Alt why", risks: "Alt risks" },
		],
		rationale: "Rationale",
	}
	if (options.templateRefId !== null) {
		item.template_ref = {
			table: "story_lines",
			id: options.templateRefId ?? "sl-en-1",
			how_used: "grounds plot",
		}
	}
	const body = yaml.dump({ choices: [item] }, { lineWidth: -1, noRefs: true })
	return `\`\`\`yaml\n${body}\`\`\``
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `choices-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	writeFixtureRepo()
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

describe("runNovelChoices", () => {
	it("runs tropes then plot and gates both YAML drafts", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		const result = await runNovelChoices(session.ctx, {
			injection: editor.injection,
			language: "zh",
		})

		expect(session.calls).toHaveLength(2)
		expect(result.novelRepo).toBe(tmpDir)
		expect(result.language).toBe("zh")
		expect(result.status).toBe("approved")
		expect(result.warnings).toEqual([])
		expect(result.artifacts.map((a) => a.outcome)).toEqual([
			"approved-as-stated",
			"approved-as-stated",
		])
		expect(session.calls[0]?.systemPrompt).toBe(loadStagePrompt("choices", "zh"))
		expect(session.calls[1]?.systemPrompt).toBe(loadStagePrompt("choices", "zh"))
		expect(session.calls[0]?.userMessage).toContain("Working language: zh")
		expect(session.calls[0]?.userMessage).toContain("Choices request:")

		const tropesPacket = parsePacket(session.calls[0]?.userMessage ?? "")
		const plotPacket = parsePacket(session.calls[1]?.userMessage ?? "")
		expect(tropesPacket.stage).toBe("tropes")
		expect(plotPacket.stage).toBe("plot")
		expect(tropesPacket.premise).toBe("一名档案员在冰封海岸追查封印。")
		expect(String(tropesPacket.outline)).toContain("档案员打开封印。")
		expect(String(tropesPacket.storyLines)).toContain("sara-investigation")
		expect(String(tropesPacket.bibleSummary)).toContain("冰封海岸")
		expect(String(tropesPacket.bibleSummary)).toContain("sara")
		expect(tropesPacket.filters).toEqual({ genre: [], tags: [] })
		const tropesRefs = tropesPacket.wikiReferences as {
			candidates: PacketCandidate[]
			picks: Array<{ rationale: string }>
		}
		expect(tropesRefs.candidates.map((c) => c.id)).toEqual(["wp-zh-1", "wp-zh-2"])
		expect(tropesRefs.picks.every((p) => p.rationale === "trope candidate")).toBe(true)
		const plotRefs = plotPacket.wikiReferences as { candidates: PacketCandidate[] }
		expect(plotRefs.candidates.map((c) => c.id)).toEqual(["sl-zh-1", "sl-zh-2"])

		const tropesPath = join(tmpDir, "story", "choices", "tropes.yaml")
		const plotPath = join(tmpDir, "story", "choices", "plot.yaml")
		const tropesDraft = `${tropesPath}.draft`
		const plotDraft = `${plotPath}.draft`
		expect(existsSync(tropesPath)).toBe(true)
		expect(existsSync(plotPath)).toBe(true)
		expect(existsSync(tropesDraft)).toBe(false)
		expect(existsSync(plotDraft)).toBe(false)
		expect(editor.opened).toEqual([tropesDraft, plotDraft])

		const tropesRaw = readFileSync(tropesPath, "utf8")
		expect(tropesRaw).toContain("status: refining")
		const tropes = yaml.load(tropesRaw) as Record<string, unknown>
		expect(tropes.status).toBe("refining")
		expect(tropes.template_refs).toEqual([
			{ table: "writing_patterns", id: "wp-zh-1", how_used: "grounds tropes" },
			{ table: "writing_patterns", id: "wp-zh-2", how_used: "grounds tropes" },
		])
		const tropesChoices = tropes.choices as Record<string, unknown>[]
		expect(tropesChoices).toHaveLength(2)
		expect(tropesChoices[0]).toEqual({
			id: "tropes-choice-1",
			title: "tropes title 1",
			template_ref: {
				table: "writing_patterns",
				id: "wp-zh-1",
				how_used: "grounds tropes",
			},
			chosen: { proposal: "tropes chosen 1", why_fits: "fits 1", risks: "risks 1" },
			alternatives: [
				{
					proposal: "tropes alt 1",
					why_fits: "alt fits 1",
					risks: "alt risks 1",
				},
			],
			rationale: "tropes rationale 1",
		})

		const plot = yaml.load(readFileSync(plotPath, "utf8")) as Record<string, unknown>
		expect(plot.status).toBe("refining")
		expect(plot.template_refs).toEqual([
			{ table: "story_lines", id: "sl-zh-1", how_used: "grounds plot" },
			{ table: "story_lines", id: "sl-zh-2", how_used: "grounds plot" },
		])
		const plotChoices = plot.choices as Record<string, unknown>[]
		expect(plotChoices).toHaveLength(2)
		expect(plotChoices[1]).toMatchObject({
			id: "plot-choice-2",
			template_ref: { table: "story_lines", id: "sl-zh-2", how_used: "grounds plot" },
		})
	})

	it("forwards genre and tags filters into the packet and tropes candidates", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		await runNovelChoices(session.ctx, {
			injection: editor.injection,
			language: "zh",
			stages: ["tropes"],
			genre: ["fantasy"],
			tags: ["revenge"],
		})
		expect(session.calls).toHaveLength(1)
		const packet = parsePacket(session.calls[0]?.userMessage ?? "")
		expect(packet.filters).toEqual({ genre: ["fantasy"], tags: ["revenge"] })
		const refs = packet.wikiReferences as { candidates: PacketCandidate[] }
		expect(refs.candidates.map((c) => c.id)).toEqual(["wp-zh-1"])
	})

	it("preserves human edits when the author saves the draft", async () => {
		const edited = [
			"status: refined",
			"template_refs:",
			"  - table: story_lines",
			"    id: sl-zh-1",
			'    how_used: "edited by author"',
			"choices:",
			"  - id: plot-choice-1",
			'    title: "Plot title 1"',
			"    template_ref:",
			"      table: story_lines",
			"      id: sl-zh-1",
			'      how_used: "edited"',
			"    chosen:",
			'      proposal: "Edited chosen proposal"',
			'      why_fits: "Edited why"',
			'      risks: "Edited risks"',
			"    alternatives: []",
			'    rationale: "Author edited rationale"',
			"",
		].join("\n")
		const session = makeSession()
		const editor = makeEditorInjection({
			onSpawn: (path) => writeFileSync(path, edited, "utf8"),
		})
		const result = await runNovelChoices(session.ctx, {
			injection: editor.injection,
			language: "zh",
			stages: ["plot"],
		})

		expect(result.status).toBe("approved")
		expect(result.artifacts[0]?.outcome).toBe("approved")
		const plotPath = join(tmpDir, "story", "choices", "plot.yaml")
		expect(readFileSync(plotPath, "utf8")).toBe(edited)
		const parsed = yaml.load(readFileSync(plotPath, "utf8")) as Record<string, unknown>
		expect(parsed.status).toBe("refined")
		const choices = parsed.choices as Record<string, unknown>[]
		expect(choices[0]).toMatchObject({
			chosen: { proposal: "Edited chosen proposal" },
			alternatives: [],
		})
	})

	it("stops on rollback at tropes without calling plot or writing finals", async () => {
		const session = makeSession()
		const editor = makeEditorInjection({ reject: () => true })
		const result = await runNovelChoices(session.ctx, {
			injection: editor.injection,
			language: "zh",
		})

		expect(result.status).toBe("rolled-back")
		expect(result.artifacts).toHaveLength(1)
		expect(result.artifacts[0]?.outcome).toBe("rolled-back")
		expect(session.calls).toHaveLength(1)
		expect(editor.opened).toEqual([join(tmpDir, "story", "choices", "tropes.yaml.draft")])
		expect(existsSync(join(tmpDir, "story", "choices", "tropes.yaml"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "choices", "tropes.yaml.draft"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "choices", "plot.yaml"))).toBe(false)
		expect(existsSync(join(tmpDir, "story", "choices", "plot.yaml.draft"))).toBe(false)
	})

	it("writes an empty refined tropes artifact for en without an LLM call", async () => {
		let calls = 0
		const session = makeSession(() => {
			calls++
			throw new Error("LLM should not be called")
		})
		const editor = makeEditorInjection()
		const result = await runNovelChoices(session.ctx, {
			injection: editor.injection,
			language: "en",
			stages: ["tropes"],
		})

		expect(calls).toBe(0)
		expect(session.calls).toHaveLength(0)
		expect(result.status).toBe("approved")
		expect(result.warnings).toEqual(["no candidates for tropes; wrote an empty tropes.yaml"])
		expect(result.artifacts).toHaveLength(1)
		expect(result.artifacts[0]?.outcome).toBe("approved-as-stated")
		const tropesPath = join(tmpDir, "story", "choices", "tropes.yaml")
		expect(editor.opened).toEqual([`${tropesPath}.draft`])
		expect(existsSync(tropesPath)).toBe(true)
		expect(existsSync(`${tropesPath}.draft`)).toBe(false)
		const parsed = yaml.load(readFileSync(tropesPath, "utf8")) as Record<string, unknown>
		expect(parsed).toEqual({ status: "refined", template_refs: [], choices: [] })
	})

	it("rejects missing or empty alternatives as invalid output", async () => {
		const session = makeSession(() => singlePlotChoiceText({ alternatives: [] }))
		const editor = makeEditorInjection()
		await expect(
			runNovelChoices(session.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects more than 3 total schemes as invalid output", async () => {
		const session = makeSession(() =>
			singlePlotChoiceText({
				alternatives: [
					{ proposal: "A1", why_fits: "W1", risks: "R1" },
					{ proposal: "A2", why_fits: "W2", risks: "R2" },
					{ proposal: "A3", why_fits: "W3", risks: "R3" },
				],
			}),
		)
		const editor = makeEditorInjection()
		await expect(
			runNovelChoices(session.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects an empty proposal as invalid output", async () => {
		const session = makeSession(() =>
			singlePlotChoiceText({
				chosen: { proposal: "", why_fits: "Why", risks: "Risks" },
			}),
		)
		const editor = makeEditorInjection()
		await expect(
			runNovelChoices(session.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/invalid LLM output/i)

		const altSession = makeSession(() =>
			singlePlotChoiceText({
				alternatives: [{ proposal: " ", why_fits: "W", risks: "R" }],
			}),
		)
		await expect(
			runNovelChoices(altSession.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/invalid LLM output/i)
	})

	it("rejects a missing or unknown template_ref with a template_refs error", async () => {
		const missing = makeSession(() => singlePlotChoiceText({ templateRefId: null }))
		const editor = makeEditorInjection()
		await expect(
			runNovelChoices(missing.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/template_refs/i)

		const unknown = makeSession(() => singlePlotChoiceText({ templateRefId: "sl-not-a-candidate" }))
		await expect(
			runNovelChoices(unknown.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/template_refs/i)

		const wrongTable = makeSession(() =>
			singlePlotChoiceText({ templateRefId: "sl-en-1" }).replace(
				"table: story_lines",
				"table: writing_patterns",
			),
		)
		await expect(
			runNovelChoices(wrongTable.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/template_refs/i)
	})

	it("throws before any LLM call when story/premise.md is missing or empty", async () => {
		const session = makeSession()
		const editor = makeEditorInjection()
		rmSync(join(tmpDir, "story", "premise.md"))
		await expect(
			runNovelChoices(session.ctx, { injection: editor.injection, language: "zh" }),
		).rejects.toThrow(/premise/i)
		expect(session.calls).toHaveLength(0)

		writeFileSync(join(tmpDir, "story", "premise.md"), "   \n", "utf8")
		await expect(
			runNovelChoices(session.ctx, { injection: editor.injection, language: "zh" }),
		).rejects.toThrow(/premise/i)
		expect(session.calls).toHaveLength(0)
	})

	it("throws choices_no_corpus before any LLM call when the wiki DB is missing", async () => {
		writeFileSync(
			join(tmpDir, ".pi", "settings.json"),
			JSON.stringify({ wikiDbPath: join(tmpDir, "missing.db") }),
			"utf8",
		)
		_resetWikiDbCache()
		const session = makeSession()
		const editor = makeEditorInjection()
		await expect(
			runNovelChoices(session.ctx, {
				injection: editor.injection,
				language: "en",
				stages: ["plot"],
			}),
		).rejects.toThrow(/corpus unavailable/i)
		expect(session.calls).toHaveLength(0)
	})

	it("routes build_choices through the route table to the choices primary", () => {
		const table = loadRouteTable(resolve(process.cwd(), "config/route.yaml"))
		const route = table.routes.find((r) => r.intent === "build_choices")
		expect(route?.agents.primary).toBe("choices")
		expect(route?.agents.support).toContain("wiki_search")
		expect(route?.triggers.keywords).toEqual(["tropes", "story tropes", "plot choices"])
		expect(route?.priority).toBe(99)
	})
})
