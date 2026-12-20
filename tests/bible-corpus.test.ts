/**
 * Tests for deterministic story-bible corpus selection
 * (extensions/stages/bible-corpus.ts).
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadBibleReferences } from "../extensions/stages/bible-corpus.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"

let tmpDir = ""
let dbPath = ""

const LONG_SUMMARY = "场景".repeat(400)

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
	const scene = db.prepare(
		"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	)
	scene.run("st-001", "南极", LONG_SUMMARY, null, "zh")
	scene.run(
		"st-002",
		"王安石变法",
		"A reform movement struggles against entrenched interests.",
		"",
		"zh",
	)
	scene.run("st-003", "鸿门宴", "A banquet that decides the balance of power.", "", "en")
	const character = db.prepare(
		"INSERT INTO character_templates (id, title, character_summaries, character_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
	)
	character.run("ct-001", "韩信", "中文字符人物模板内容", "", "en")
	character.run("ct-002", "曹操", "第二个中文人物模板", "", "zh")
	db.close()
}

function writeSettings(wikiDbPath: string): void {
	mkdirSync(join(tmpDir, ".pi"), { recursive: true })
	writeFileSync(join(tmpDir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath }), "utf8")
}

beforeEach(() => {
	tmpDir = join(tmpdir(), `bible-corpus-${Date.now()}-${Math.random().toString(36).slice(2)}`)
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

describe("loadBibleReferences", () => {
	it("returns only physical-title scene_templates rows for the world stage", () => {
		const result = loadBibleReferences(tmpDir, "world")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected world references")
		expect(result.query.length).toBeGreaterThan(0)
		expect(result.reranked).toBe(false)
		expect(result.candidates.map((c) => c.id)).toEqual(["st-001"])
		const candidate = result.candidates[0]
		if (!candidate) throw new Error("expected a candidate")
		expect(candidate.table).toBe("scene_templates")
		expect(candidate.title).toBe("南极")
		expect(candidate.language).toBe("")
		expect(candidate.snippet).toBe("")
		expect(candidate.bm25).toBe(0)
		expect(result.picks).toEqual([
			{ table: "scene_templates", id: "st-001", rationale: "corpus candidate" },
		])
	})

	it("returns only non-physical scene_templates rows for the politics stage", () => {
		const result = loadBibleReferences(tmpDir, "politics")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected politics references")
		expect(result.candidates.map((c) => c.id)).toEqual(["st-002", "st-003"])
		for (const candidate of result.candidates) {
			expect(candidate.table).toBe("scene_templates")
		}
	})

	it("returns character_templates rows without filtering on language_code", () => {
		const result = loadBibleReferences(tmpDir, "characters")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected character references")
		expect(result.candidates.map((c) => c.id)).toEqual(["ct-001", "ct-002"])
		for (const candidate of result.candidates) {
			expect(candidate.table).toBe("character_templates")
		}
	})

	it("truncates summaries to at most 600 characters", () => {
		const result = loadBibleReferences(tmpDir, "world")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected world references")
		const summary = result.candidates[0]?.summary ?? ""
		expect(summary.length).toBe(600)
		expect(summary).toBe(LONG_SUMMARY.slice(0, 600))
	})

	it("caps candidates at 5 in SQL rowid order", () => {
		const db = new DatabaseSync(dbPath)
		const scene = db.prepare(
			"INSERT INTO scene_templates (id, title, scene_summaries, scene_synopses, language_code) VALUES (?, ?, ?, ?, ?)",
		)
		const physicalTitles = [
			"冥王星的日出",
			"侏罗纪的丛林",
			"三叠纪的地球",
			"寒武纪的地球",
			"马里亚纳海沟底部",
			"珠穆朗玛峰峰顶",
		]
		physicalTitles.forEach((title, index) => {
			scene.run(`st-extra-${index}`, title, `summary ${index}`, "", "en")
		})
		db.close()
		_resetWikiDbCache()

		const result = loadBibleReferences(tmpDir, "world")
		expect(result).not.toBeNull()
		if (!result) throw new Error("expected world references")
		expect(result.candidates).toHaveLength(5)
		expect(result.candidates.map((c) => c.id)).toEqual([
			"st-001",
			"st-extra-0",
			"st-extra-1",
			"st-extra-2",
			"st-extra-3",
		])
	})

	it("returns null when the wiki DB is missing", () => {
		writeSettings(join(tmpDir, "does-not-exist.db"))
		_resetWikiDbCache()
		expect(loadBibleReferences(tmpDir, "world")).toBeNull()
		expect(loadBibleReferences(tmpDir, "characters")).toBeNull()
	})

	it("returns null when no candidates match the stage", () => {
		const db = new DatabaseSync(dbPath)
		db.exec("DELETE FROM scene_templates")
		db.close()
		_resetWikiDbCache()
		expect(loadBibleReferences(tmpDir, "world")).toBeNull()
		expect(loadBibleReferences(tmpDir, "politics")).toBeNull()
	})
})
