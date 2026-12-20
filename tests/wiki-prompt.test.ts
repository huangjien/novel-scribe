/**
 * Tests for the wst `prompts` lookup (extensions/wiki/prompt.ts).
 * Uses a temp SQLite DB with the real `prompts` schema — no snapshot.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { _resetWikiDbCache, DatabaseSync, resolveWikiDbPath } from "../extensions/wiki/db.ts"
import { lookupWstPrompt } from "../extensions/wiki/index.ts"

const PROMPTS_SCHEMA = `
CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  prompt_key TEXT NOT NULL,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'supabase',
  UNIQUE (user_id, prompt_key, language)
);
`

interface FixtureRow {
	readonly promptKey: string
	readonly language: string
	readonly content: string
	readonly isPublic?: number
	readonly updatedAt?: string
}

const FIXTURE_ROWS: readonly FixtureRow[] = [
	{
		promptKey: "system.snowflake_page",
		language: "en",
		content: "EN snowflake page prompt",
		isPublic: 1,
		updatedAt: "2026-01-01T00:00:00Z",
	},
	{
		promptKey: "system.snowflake_page",
		language: "zh",
		content: "中文雪花页提示词",
		isPublic: 1,
		updatedAt: "2026-01-02T00:00:00Z",
	},
	{
		promptKey: "system.qa.direct",
		language: "en",
		content: "EN QA direct prompt",
		isPublic: 1,
		updatedAt: "2026-01-03T00:00:00Z",
	},
	{
		promptKey: "system.snowflake.refine_paragraph",
		language: "zh",
		content: "中文段落润色提示词",
		isPublic: 1,
		updatedAt: "2026-01-04T00:00:00Z",
	},
	{
		promptKey: "system.snowflake.expanded_sysnopsis",
		language: "en",
		content: "EN expanded sysnopsis prompt",
		isPublic: 0,
		updatedAt: "2026-01-05T00:00:00Z",
	},
]

let tmpDir = ""
let dbPath = ""

function createProject(rows: readonly FixtureRow[] | null): { cwd: string; dbPath: string } {
	const dir = mkdtempSync(join(tmpdir(), "wst-prompt-"))
	const path = join(dir, "wiki.db")
	const db = new DatabaseSync(path)
	if (rows !== null) {
		db.exec(PROMPTS_SCHEMA)
		const insert = db.prepare(
			`INSERT INTO prompts (id, user_id, prompt_key, language, content, is_public, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		rows.forEach((row, i) => {
			insert.run(
				`row-${i}`,
				"user-1",
				row.promptKey,
				row.language,
				row.content,
				row.isPublic ?? 1,
				row.updatedAt ?? "2026-01-01T00:00:00Z",
				row.updatedAt ?? "2026-01-01T00:00:00Z",
			)
		})
	} else {
		db.exec("CREATE TABLE unrelated (id TEXT PRIMARY KEY)")
	}
	db.close()
	mkdirSync(join(dir, ".pi"), { recursive: true })
	writeFileSync(join(dir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath: path }), "utf8")
	return { cwd: dir, dbPath: path }
}

beforeEach(() => {
	_resetWikiDbCache()
	tmpDir = ""
	dbPath = ""
})

afterEach(() => {
	_resetWikiDbCache()
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
})

describe("lookupWstPrompt", () => {
	beforeEach(() => {
		const fixture = createProject(FIXTURE_ROWS)
		tmpDir = fixture.cwd
		dbPath = fixture.dbPath
	})

	it("returns the requested zh row with resolved source path", () => {
		const result = lookupWstPrompt(tmpDir, "system.snowflake_page", "zh")
		expect(result).toEqual({
			found: true,
			prompt_key: "system.snowflake_page",
			language: "zh",
			content: "中文雪花页提示词",
			source: resolve(dbPath),
		})
		if (result.found) {
			expect(result.source).toBe(resolveWikiDbPath(tmpDir))
		}
	})

	it("returns the requested en row of a bilingual key", () => {
		const result = lookupWstPrompt(tmpDir, "system.snowflake_page", "en")
		expect(result).toEqual({
			found: true,
			prompt_key: "system.snowflake_page",
			language: "en",
			content: "EN snowflake page prompt",
			source: resolve(dbPath),
		})
	})

	it("falls back to en when an en-only key is requested in zh", () => {
		const result = lookupWstPrompt(tmpDir, "system.qa.direct", "zh")
		expect(result.found).toBe(true)
		if (result.found) {
			expect(result.language).toBe("en")
			expect(result.content).toBe("EN QA direct prompt")
		}
	})

	it("falls back to zh when a zh-only key is requested in en", () => {
		const result = lookupWstPrompt(tmpDir, "system.snowflake.refine_paragraph", "en")
		expect(result.found).toBe(true)
		if (result.found) {
			expect(result.language).toBe("zh")
			expect(result.content).toBe("中文段落润色提示词")
		}
	})

	it("finds the typo key system.snowflake.expanded_sysnopsis", () => {
		const result = lookupWstPrompt(tmpDir, "system.snowflake.expanded_sysnopsis", "zh")
		expect(result.found).toBe(true)
		if (result.found) {
			expect(result.language).toBe("en")
			expect(result.content).toBe("EN expanded sysnopsis prompt")
		}
	})

	it("returns missing_key with sorted distinct available keys for an unknown key", () => {
		const result = lookupWstPrompt(tmpDir, "system.does_not_exist", "en")
		expect(result).toEqual({
			found: false,
			reason: "missing_key",
			available_keys: [
				"system.qa.direct",
				"system.snowflake.expanded_sysnopsis",
				"system.snowflake.refine_paragraph",
				"system.snowflake_page",
			],
		})
	})

	it("returns db_unavailable with empty keys when the DB file is missing", () => {
		tmpDir = mkdtempSync(join(tmpdir(), "wst-prompt-missing-"))
		mkdirSync(join(tmpDir, ".pi"), { recursive: true })
		writeFileSync(
			join(tmpDir, ".pi", "settings.json"),
			JSON.stringify({ wikiDbPath: join(tmpDir, "does-not-exist.db") }),
			"utf8",
		)
		const result = lookupWstPrompt(tmpDir, "system.snowflake_page", "en")
		expect(result).toEqual({ found: false, reason: "db_unavailable", available_keys: [] })
	})

	it("returns db_unavailable when the prompts table is absent", () => {
		const project = createProject(null)
		rmSync(tmpDir, { recursive: true, force: true })
		tmpDir = project.cwd
		dbPath = project.dbPath
		_resetWikiDbCache()
		const result = lookupWstPrompt(tmpDir, "system.snowflake_page", "en")
		expect(result).toEqual({ found: false, reason: "db_unavailable", available_keys: [] })
	})
})
