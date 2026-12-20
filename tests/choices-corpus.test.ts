/**
 * Tests for the deterministic choices corpus lookup
 * (extensions/stages/choices-corpus.ts).
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadChoicesReferences } from "../extensions/stages/choices-corpus.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""
let dbPath = ""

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

function seedDb(): void {
	const db = new DatabaseSync(dbPath)
	db.exec(SCHEMA)
	const insertPattern = db.prepare(
		"INSERT INTO writing_patterns (id, title, description, content, usage_rules, language) VALUES (?, ?, ?, ?, ?, ?)",
	)
	insertPattern.run(
		"wp-1",
		"Slow Burn",
		"Slow burn revenge description",
		"content 1",
		'{"genre":["fantasy","romance"],"tags":["revenge","slow-burn"]}',
		"zh",
	)
	insertPattern.run("wp-2", "Invalid Rules", "", "Invalid rules content", "not-json", "zh")
	insertPattern.run(
		"wp-3",
		"Mystery Twist",
		"Mystery twist description",
		"content 3",
		'{"genre":["mystery"],"tags":["twist"]}',
		"zh",
	)
	insertPattern.run(
		"wp-4",
		"Urban Rise",
		"Urban rise description",
		"content 4",
		'{"genre":["urban"],"tags":["revenge","power"]}',
		"zh",
	)
	insertPattern.run(
		"wp-5",
		"Fifth Pattern",
		"Fifth pattern description",
		"content 5",
		'{"genre":["fantasy"],"tags":["power"]}',
		"zh",
	)
	const insertLine = db.prepare(
		"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
	)
	insertLine.run("sl-en-1", "Hero's Journey", "en", "EN hero content", "en")
	insertLine.run("sl-en-2", "Save the Cat", "en", "EN save the cat content", "en")
	insertLine.run("sl-en-3", "Three Act", "en", "EN three act content", "en")
	insertLine.run("sl-en-4", "Fourth EN", "en", "EN fourth content", "en")
	insertLine.run("sl-zh-1", "三幕式", "zh", "中文三幕式结构内容", "zh")
	insertLine.run("sl-zh-2", "英雄之旅", "zh", "中文英雄之旅结构内容", "zh")
	db.close()
}

function writeSettings(wikiDbPath: string): void {
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(join(tmpDir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath }), "utf8")
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `choices-corpus-${Date.now()}-${Math.random().toString(36).slice(2)}`)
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

describe("loadChoicesReferences — tropes", () => {
	it("returns rows capped at 3 in rowid order with non-throwing usage_rules parsing", () => {
		const result = loadChoicesReferences(tmpDir, "tropes", "zh")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected corpus")
		expect(result.query).toBe("choices tropes: premise")
		expect(result.reranked).toBe(false)
		expect(result.candidates.map((c) => c.id)).toEqual(["wp-1", "wp-2", "wp-3"])
		expect(result.candidates[0]).toEqual({
			table: "writing_patterns",
			id: "wp-1",
			title: "Slow Burn",
			summary: "Slow burn revenge description",
			snippet: "",
			language: "",
			bm25: 0,
		})
		expect(result.candidates[1]).toMatchObject({
			id: "wp-2",
			summary: "Invalid rules content",
		})
		expect(result.picks.map((p) => p.rationale)).toEqual([
			"trope candidate",
			"trope candidate",
			"trope candidate",
		])
		expect(result.picks.map((p) => p.id)).toEqual(["wp-1", "wp-2", "wp-3"])
	})

	it("truncates candidate summaries to 600 chars", () => {
		const db = new DatabaseSync(dbPath)
		db.prepare("UPDATE writing_patterns SET description = ? WHERE id = ?").run(
			"长".repeat(1000),
			"wp-1",
		)
		db.close()
		_resetWikiDbCache()

		const result = loadChoicesReferences(tmpDir, "tropes", "zh")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected corpus")
		expect(result.candidates[0]?.summary).toHaveLength(600)
		expect(result.candidates[0]?.summary).toBe("长".repeat(600))
	})

	it("keeps only rows matching a requested genre", () => {
		const result = loadChoicesReferences(tmpDir, "tropes", "zh", { genre: ["mystery"] })
		expect(result?.candidates.map((c) => c.id)).toEqual(["wp-3"])
		expect(result?.query).toBe("choices tropes: genre=mystery")

		const multi = loadChoicesReferences(tmpDir, "tropes", "zh", {
			genre: ["fantasy", "urban"],
		})
		expect(multi?.candidates.map((c) => c.id)).toEqual(["wp-1", "wp-4", "wp-5"])
	})

	it("keeps rows overlapping requested tags", () => {
		const result = loadChoicesReferences(tmpDir, "tropes", "zh", { tags: ["revenge"] })
		expect(result?.candidates.map((c) => c.id)).toEqual(["wp-1", "wp-4"])
		expect(result?.query).toBe("choices tropes: tags=revenge")
	})

	it("applies genre and tags as AND (any overlap within each)", () => {
		const both = loadChoicesReferences(tmpDir, "tropes", "zh", {
			genre: ["fantasy"],
			tags: ["revenge"],
		})
		expect(both?.candidates.map((c) => c.id)).toEqual(["wp-1"])

		const none = loadChoicesReferences(tmpDir, "tropes", "zh", {
			genre: ["fantasy"],
			tags: ["twist"],
		})
		expect(none).not.toBeNull()
		expect(none?.candidates).toEqual([])
		expect(none?.picks).toEqual([])
		expect(none?.reranked).toBe(false)
	})

	it("does not match rows with invalid usage_rules when filters are active", () => {
		const result = loadChoicesReferences(tmpDir, "tropes", "zh", { genre: ["fantasy"] })
		expect(result?.candidates.map((c) => c.id)).toEqual(["wp-1", "wp-5"])
	})

	it("returns an empty WikiResult for English without opening the DB", () => {
		writeSettings(join(tmpDir, "missing.db"))
		_resetWikiDbCache()
		const result = loadChoicesReferences(tmpDir, "tropes", "en")
		expect(result).not.toBeNull()
		expect(result?.query).toBe("choices tropes: no writing_patterns source for en")
		expect(result?.candidates).toEqual([])
		expect(result?.picks).toEqual([])
		expect(result?.reranked).toBe(false)
	})

	it("returns null when the wiki DB is missing for zh", () => {
		writeSettings(join(tmpDir, "missing.db"))
		_resetWikiDbCache()
		expect(loadChoicesReferences(tmpDir, "tropes", "zh")).toBeNull()
	})

	it("returns an empty WikiResult when writing_patterns is empty", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM writing_patterns")
		db.close()
		_resetWikiDbCache()
		const result = loadChoicesReferences(tmpDir, "tropes", "zh")
		expect(result).not.toBeNull()
		expect(result?.candidates).toEqual([])
		expect(result?.picks).toEqual([])
	})
})

describe("loadChoicesReferences — plot", () => {
	it("picks the current language and caps at 3", () => {
		const en = loadChoicesReferences(tmpDir, "plot", "en")
		expect(en?.candidates.map((c) => c.id)).toEqual(["sl-en-1", "sl-en-2", "sl-en-3"])
		expect(en?.candidates[0]).toEqual({
			table: "story_lines",
			id: "sl-en-1",
			title: "Hero's Journey",
			summary: "EN hero content",
			snippet: "",
			language: "",
			bm25: 0,
		})
		expect(en?.picks.every((p) => p.rationale === "plot structure candidate")).toBe(true)
		expect(en?.reranked).toBe(false)

		const zh = loadChoicesReferences(tmpDir, "plot", "zh")
		expect(zh?.candidates.map((c) => c.id)).toEqual(["sl-zh-1", "sl-zh-2"])
	})

	it("falls back from zh to en, then to all rows", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines WHERE language = 'zh'")
		db.close()
		_resetWikiDbCache()
		expect(loadChoicesReferences(tmpDir, "plot", "zh")?.candidates.map((c) => c.id)).toEqual([
			"sl-en-1",
			"sl-en-2",
			"sl-en-3",
		])

		const db2 = new DatabaseSync(dbPath)
		db2.exec("DELETE FROM story_lines WHERE language = 'en'")
		db2
			.prepare(
				"INSERT INTO story_lines (id, title, description, content, language) VALUES (?, ?, ?, ?, ?)",
			)
			.run("sl-ja-1", "Other", "ja", "Other language structure.", "ja")
		db2.close()
		_resetWikiDbCache()
		expect(loadChoicesReferences(tmpDir, "plot", "zh")?.candidates.map((c) => c.id)).toEqual([
			"sl-ja-1",
		])
	})

	it("returns null when the wiki DB is missing", () => {
		writeSettings(join(tmpDir, "missing.db"))
		_resetWikiDbCache()
		expect(loadChoicesReferences(tmpDir, "plot", "en")).toBeNull()
	})

	it("returns an empty WikiResult (not null) when story_lines is empty", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM story_lines")
		db.close()
		_resetWikiDbCache()
		const result = loadChoicesReferences(tmpDir, "plot", "en")
		expect(result).not.toBeNull()
		expect(result?.candidates).toEqual([])
		expect(result?.picks).toEqual([])
		expect(result?.reranked).toBe(false)
	})
})
