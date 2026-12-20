/**
 * Tests for deterministic outline structure selection
 * (extensions/stages/outline-corpus.ts).
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadOutlineStructure } from "../extensions/stages/outline-corpus.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""
let dbPath = ""

const LONG_CONTENT = "长".repeat(1500)

const STORY_LINES_SCHEMA = `
CREATE TABLE story_lines (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	description TEXT,
	content TEXT,
	language TEXT
);
`

function seedDb(path: string, contentForEn1 = "Hero's journey structure content."): void {
	const db = new DatabaseSync(path)
	db.exec(STORY_LINES_SCHEMA)
	const insert = db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	)
	insert.run("sl-zh-1", "三幕式", "zh desc", "中文结构内容", "zh")
	insert.run("sl-zh-2", "英雄之旅", "zh desc", "第二中文结构", "zh")
	insert.run("sl-en-1", "Hero's Journey", "en desc", contentForEn1, "en")
	insert.run("sl-en-2", "Save the Cat", "en desc", "Second English structure.", "en")
	db.close()
}

function writeSettings(wikiDbPath: string): void {
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(join(tmpDir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath }), "utf8")
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `outline-corpus-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	dbPath = join(tmpDir, "corpus.db")
	seedDb(dbPath)
	writeSettings(dbPath)
	_resetWikiDbCache()
})

afterEach(() => {
	_resetWikiDbCache()
	rmSync(tmpDir, { recursive: true, force: true })
})

describe("loadOutlineStructure", () => {
	it("picks the first row of the current language (en)", () => {
		const result = loadOutlineStructure(tmpDir, "en")
		expect(result.found).toBe(true)
		if (!result.found) throw new Error("expected structure")
		expect(result.structure.id).toBe("sl-en-1")
		expect(result.structure.title).toBe("Hero's Journey")
		expect(result.structure.language).toBe("en")
		expect(result.structure.content).toBe("Hero's journey structure content.")
		expect(result.references.query).toBe("story_lines structure: Hero's Journey")
		expect(result.references.reranked).toBe(false)
		expect(result.references.picks).toEqual([
			{ table: "story_lines", id: "sl-en-1", rationale: "selected structure" },
		])
		expect(result.references.candidates).toHaveLength(1)
		expect(result.references.candidates[0]).toMatchObject({
			table: "story_lines",
			id: "sl-en-1",
			title: "Hero's Journey",
			summary: "Hero's journey structure content.",
			snippet: "",
			language: "en",
			bm25: 0,
		})
	})

	it("picks the first zh row when language is zh", () => {
		const result = loadOutlineStructure(tmpDir, "zh")
		expect(result.found).toBe(true)
		if (!result.found) throw new Error("expected structure")
		expect(result.structure.id).toBe("sl-zh-1")
		expect(result.structure.language).toBe("zh")
	})

	it("falls back to en rows when zh has no rows", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines WHERE language = 'zh'")
		db.close()
		_resetWikiDbCache()

		const result = loadOutlineStructure(tmpDir, "zh")
		expect(result.found).toBe(true)
		if (!result.found) throw new Error("expected structure")
		expect(result.structure.id).toBe("sl-en-1")
		expect(result.structure.language).toBe("en")
	})

	it("selects an explicit structure id across languages", () => {
		const result = loadOutlineStructure(tmpDir, "en", "sl-zh-2")
		expect(result.found).toBe(true)
		if (!result.found) throw new Error("expected structure")
		expect(result.structure.id).toBe("sl-zh-2")
		expect(result.structure.title).toBe("英雄之旅")
		expect(result.references.picks[0]?.id).toBe("sl-zh-2")
	})

	it("returns missing_structure with available ids for an unknown id", () => {
		const result = loadOutlineStructure(tmpDir, "en", "does-not-exist")
		expect(result.found).toBe(false)
		if (result.found) throw new Error("expected miss")
		expect(result.reason).toBe("missing_structure")
		expect(result.detail).toContain('"does-not-exist"')
		expect(result.detail).toContain("sl-zh-1")
		expect(result.detail).toContain("sl-en-1")
	})

	it("returns db_unavailable when the wiki DB is missing", () => {
		writeSettings(join(tmpDir, "missing.db"))
		_resetWikiDbCache()
		const result = loadOutlineStructure(tmpDir, "en")
		expect(result.found).toBe(false)
		if (result.found) throw new Error("expected miss")
		expect(result.reason).toBe("db_unavailable")
		expect(result.detail.length).toBeGreaterThan(0)
	})

	it("returns no_rows when story_lines is empty", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines")
		db.close()
		_resetWikiDbCache()
		const result = loadOutlineStructure(tmpDir, "en")
		expect(result.found).toBe(false)
		if (result.found) throw new Error("expected miss")
		expect(result.reason).toBe("no_rows")
	})

	it("caps candidate summary at 600 chars and structure content at 1200 chars", () => {
		const db = new DatabaseSync(dbPath)
		db.prepare("UPDATE story_lines SET content = ? WHERE id = ?").run(LONG_CONTENT, "sl-en-1")
		db.close()
		_resetWikiDbCache()

		const result = loadOutlineStructure(tmpDir, "en")
		expect(result.found).toBe(true)
		if (!result.found) throw new Error("expected structure")
		expect(result.structure.content).toHaveLength(1200)
		expect(result.references.candidates[0]?.summary).toHaveLength(600)
		expect(result.references.candidates[0]?.summary).toBe(LONG_CONTENT.slice(0, 600))
	})
})
