/**
 * Tests for the `lookup_wst_prompt` pi tool wrapper
 * (extensions/tools/lookup-wst-prompt.ts). Uses a temp SQLite DB with
 * the real `prompts` schema — no snapshot dependency.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { registerLookupWstPromptTool } from "../extensions/tools/lookup-wst-prompt.ts"
import { _resetWikiDbCache, DatabaseSync } from "../extensions/wiki/db.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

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
}

const FIXTURE_ROWS: readonly FixtureRow[] = [
	{
		promptKey: "system.snowflake_page",
		language: "en",
		content: "EN snowflake page prompt",
	},
	{
		promptKey: "system.snowflake_page",
		language: "zh",
		content: "中文雪花页提示词",
	},
	{
		promptKey: "system.qa.direct",
		language: "en",
		content: "EN QA direct prompt",
	},
]

let tmpDir = ""

function createProject(withPromptsTable = true): string {
	const dir = mkdtempSync(join(tmpdir(), "wst-prompt-tool-"))
	const dbPath = join(dir, "wiki.db")
	const db = new DatabaseSync(dbPath)
	if (withPromptsTable) {
		db.exec(PROMPTS_SCHEMA)
		const insert = db.prepare(
			`INSERT INTO prompts (id, user_id, prompt_key, language, content, is_public, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
		)
		FIXTURE_ROWS.forEach((row, i) => {
			insert.run(
				`row-${i}`,
				"user-1",
				row.promptKey,
				row.language,
				row.content,
				"2026-01-01T00:00:00Z",
				"2026-01-01T00:00:00Z",
			)
		})
	} else {
		db.exec("CREATE TABLE unrelated (id TEXT PRIMARY KEY)")
	}
	db.close()
	mkdirSync(join(dir, ".pi"), { recursive: true })
	writeFileSync(join(dir, ".pi", "settings.json"), JSON.stringify({ wikiDbPath: dbPath }), "utf8")
	return dir
}

interface ToolResult {
	readonly content: readonly { readonly type: string; readonly text: string }[]
	readonly details: Record<string, unknown>
}

async function runTool(cwd: string, params: Record<string, unknown>): Promise<ToolResult> {
	const pi = makeFakePi()
	registerLookupWstPromptTool(pi)
	const tool = pi.get("lookup_wst_prompt")
	return (await tool.execute(
		"call-1",
		params,
		undefined,
		undefined,
		makeFakeCtx({ cwd }),
	)) as ToolResult
}

beforeEach(() => {
	_resetWikiDbCache()
	tmpDir = ""
})

afterEach(() => {
	_resetWikiDbCache()
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
})

describe("lookup_wst_prompt tool wrapper", () => {
	it("registers with metadata and prompts mentioning the tool name", () => {
		const pi = makeFakePi()
		registerLookupWstPromptTool(pi)
		expect(pi.has("lookup_wst_prompt")).toBe(true)
		const spec = pi.get("lookup_wst_prompt").spec
		expect(spec.name).toBe("lookup_wst_prompt")
		expect(spec.label).toBe("Lookup WST Prompt")
		expect(typeof spec.promptSnippet).toBe("string")
		expect((spec.promptSnippet as string).length).toBeGreaterThan(0)
		const guidelines = spec.promptGuidelines as string[]
		expect(Array.isArray(guidelines)).toBe(true)
		expect(guidelines.length).toBeGreaterThan(0)
		for (const g of guidelines) {
			expect(g).toContain("lookup_wst_prompt")
		}
	})

	it("returns content text and structured details for an explicit zh hit", async () => {
		tmpDir = createProject()
		const result = await runTool(tmpDir, {
			prompt_key: "system.snowflake_page",
			language: "zh",
		})
		expect(result.content[0]?.text).toBe("中文雪花页提示词")
		expect(result.details).toMatchObject({
			found: true,
			prompt_key: "system.snowflake_page",
			language: "zh",
			content: "中文雪花页提示词",
		})
		expect(String(result.details.source)).toContain("wiki.db")
	})

	it("defaults to English when no language is supplied", async () => {
		tmpDir = createProject()
		const result = await runTool(tmpDir, { prompt_key: "system.snowflake_page" })
		expect(result.content[0]?.text).toBe("EN snowflake page prompt")
		expect(result.details).toMatchObject({
			found: true,
			language: "en",
			content: "EN snowflake page prompt",
		})
	})

	it("returns a localised miss note with available keys for an unknown key without throwing", async () => {
		tmpDir = createProject()
		const result = await runTool(tmpDir, { prompt_key: "system.unknown", language: "en" })
		const text = result.content[0]?.text ?? ""
		expect(text).toContain("system.unknown")
		expect(text).toContain("missing_key")
		expect(text).toContain("system.qa.direct")
		expect(text).toContain("system.snowflake_page")
		expect(result.details).toEqual({
			found: false,
			reason: "missing_key",
			available_keys: ["system.qa.direct", "system.snowflake_page"],
		})
	})

	it("returns the Chinese miss note with available keys for an unknown key", async () => {
		tmpDir = createProject()
		const result = await runTool(tmpDir, { prompt_key: "system.unknown", language: "zh" })
		expect(result.content[0]?.text).toBe(
			`lookup_wst_prompt：未找到提示词键「system.unknown」（原因：missing_key）。\n可用键：system.qa.direct, system.snowflake_page`,
		)
		expect(result.details).toEqual({
			found: false,
			reason: "missing_key",
			available_keys: ["system.qa.direct", "system.snowflake_page"],
		})
	})

	it("returns the Chinese miss note with an empty-keys placeholder when the DB is missing", async () => {
		tmpDir = mkdtempSync(join(tmpdir(), "wst-prompt-tool-missing-zh-"))
		mkdirSync(join(tmpDir, ".pi"), { recursive: true })
		writeFileSync(
			join(tmpDir, ".pi", "settings.json"),
			JSON.stringify({ wikiDbPath: join(tmpDir, "does-not-exist.db") }),
			"utf8",
		)
		const result = await runTool(tmpDir, { prompt_key: "system.snowflake_page", language: "zh" })
		expect(result.content[0]?.text).toBe(
			"lookup_wst_prompt：维基数据库不可用（原因：db_unavailable）。",
		)
	})

	it("returns a db_unavailable miss note and details when the DB is missing without throwing", async () => {
		tmpDir = mkdtempSync(join(tmpdir(), "wst-prompt-tool-missing-"))
		mkdirSync(join(tmpDir, ".pi"), { recursive: true })
		writeFileSync(
			join(tmpDir, ".pi", "settings.json"),
			JSON.stringify({ wikiDbPath: join(tmpDir, "does-not-exist.db") }),
			"utf8",
		)
		const result = await runTool(tmpDir, { prompt_key: "system.snowflake_page", language: "en" })
		const text = result.content[0]?.text ?? ""
		expect(text).toContain("unavailable")
		expect(text).toContain("db_unavailable")
		expect(result.details).toEqual({
			found: false,
			reason: "db_unavailable",
			available_keys: [],
		})
	})

	it("handles a DB without the prompts table without throwing", async () => {
		tmpDir = createProject(false)
		const result = await runTool(tmpDir, { prompt_key: "system.snowflake_page", language: "en" })
		expect(result.content[0]?.text ?? "").toContain("db_unavailable")
		expect(result.details).toEqual({
			found: false,
			reason: "db_unavailable",
			available_keys: [],
		})
	})
})
