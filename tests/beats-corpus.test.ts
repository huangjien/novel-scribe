/**
 * Tests for the deterministic beats corpus lookup
 * (extensions/stages/beats-corpus.ts).
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadBeatsReferences } from "../extensions/stages/beats-corpus.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""
let dbPath = ""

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

const LONG_CONTENT = "长".repeat(1500)

function seedDb(options: { sceneCount?: number } = {}): void {
	const db = new DatabaseSync(dbPath)
	db.exec(SCHEMA)
	const insertLine = db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	)
	insertLine.run("sl-zh-1", "三幕式", "zh", "中文三幕式结构内容", "zh")
	insertLine.run("sl-en-1", "Hero's Journey", "en", "Hero's journey structure content.", "en")
	insertLine.run("sl-en-2", "Save the Cat", "en", "Second English structure.", "en")
	const insertScene = db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	)
	const count = options.sceneCount ?? 3
	for (let i = 1; i <= count; i++) {
		insertScene.run(`st-${i}`, `Scene ${i}`, `Scene summary ${i}.`, "", "en")
	}
	db.close()
}

function writeSettings(wikiDbPath: string): void {
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(join(tmpDir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath }), "utf8")
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `beats-corpus-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	dbPath = join(tmpDir, "corpus.db")
	seedDb()
	writeSettings(dbPath)
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("loadBeatsReferences", () => {
	it("selects a structure by explicit id", () => {
		const result = loadBeatsReferences(tmpDir, "en", "sl-zh-1")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected corpus")
		expect(result.structure).toEqual({
			id: "sl-zh-1",
			title: "三幕式",
			content: "中文三幕式结构内容",
		})
		expect(result.references.query).toBe("beats corpus: 三幕式")
		expect(result.references.reranked).toBe(false)
	})

	it("falls back to the first row of the current language when no id is given", () => {
		const en = loadBeatsReferences(tmpDir, "en")
		expect(en?.structure.id).toBe("sl-en-1")
		const zh = loadBeatsReferences(tmpDir, "zh")
		expect(zh?.structure.id).toBe("sl-zh-1")
	})

	it("falls back to en when zh has no rows, then to any row", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines WHERE language = 'zh'")
		db.close()
		_resetWikiDbCache()
		expect(loadBeatsReferences(tmpDir, "zh")?.structure.id).toBe("sl-en-1")

		const db2 = new DatabaseSync(dbPath)
		db2.exec("DELETE FROM story_lines WHERE language = 'en'")
		db2
			.prepare(
				"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
			)
			.run("sl-ja-1", "Other", "ja", "Other language structure.", "ja")
		db2.close()
		_resetWikiDbCache()
		expect(loadBeatsReferences(tmpDir, "zh")?.structure.id).toBe("sl-ja-1")
	})

	it("lists the selected story_lines first, then up to 5 scene_templates", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM scene_templates")
		const insertScene = db.prepare(
			"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
		)
		for (let i = 1; i <= 7; i++) {
			insertScene.run(`st-${i}`, `Scene ${i}`, `Scene summary ${i}.`, "", "en")
		}
		db.close()
		_resetWikiDbCache()

		const result = loadBeatsReferences(tmpDir, "en")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected corpus")
		const candidates = result.references.candidates
		expect(candidates).toHaveLength(6)
		expect(candidates[0]).toEqual({
			table: "story_lines",
			id: "sl-en-1",
			title: "Hero's Journey",
			summary: "Hero's journey structure content.",
			snippet: "",
			language: "",
			bm25: 0,
		})
		expect(candidates.slice(1).map((c) => c.id)).toEqual(["st-1", "st-2", "st-3", "st-4", "st-5"])
		expect(candidates[1]).toMatchObject({
			table: "scene_templates",
			id: "st-1",
			title: "Scene 1",
			summary: "Scene summary 1.",
		})
		expect(result.references.picks[0]).toEqual({
			table: "story_lines",
			id: "sl-en-1",
			rationale: "selected structure",
		})
		expect(result.references.picks.slice(1).every((p) => p.rationale === "scene skeleton")).toBe(
			true,
		)
	})

	it("truncates candidate summaries to 600 chars and structure content to 1200 chars", () => {
		const db = new DatabaseSync(dbPath)
		db.prepare("UPDATE story_lines SET content = ? WHERE id = ?").run(LONG_CONTENT, "sl-en-1")
		db.prepare("UPDATE scene_templates SET scene_summaries = ? WHERE id = ?").run(
			LONG_CONTENT,
			"st-1",
		)
		db.close()
		_resetWikiDbCache()

		const result = loadBeatsReferences(tmpDir, "en")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected corpus")
		expect(result.structure.content).toHaveLength(1200)
		expect(result.references.candidates[0]?.summary).toHaveLength(600)
		expect(result.references.candidates[0]?.summary).toBe(LONG_CONTENT.slice(0, 600))
		expect(result.references.candidates[1]?.summary).toHaveLength(600)
	})

	it("returns null when the wiki DB is missing", () => {
		writeSettings(join(tmpDir, "missing.db"))
		_resetWikiDbCache()
		expect(loadBeatsReferences(tmpDir, "en")).toBeNull()
	})

	it("returns null when story_lines is empty", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines")
		db.close()
		_resetWikiDbCache()
		expect(loadBeatsReferences(tmpDir, "en")).toBeNull()
	})
})
