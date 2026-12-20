/** LLM Wiki — wst `prompts` table lookup (ADR-0014 §2, Q40). */

import { resolve } from "node:path"
import type { Language } from "../i18n/language.ts"
import { type DatabaseSyncInstance, openWikiDb, resolveWikiDbPath } from "./db.ts"

export type LookupWstPromptResult =
	| { found: true; prompt_key: string; language: Language; content: string; source: string }
	| { found: false; reason: "missing_key" | "db_unavailable"; available_keys: readonly string[] }

function dbUnavailable(): LookupWstPromptResult {
	return { found: false, reason: "db_unavailable", available_keys: [] }
}

function pickRow(rows: readonly Record<string, unknown>[], lang: Language) {
	const ordered: Language[] = lang === "zh" ? ["zh", "en"] : ["en", "zh"]
	for (const preferred of ordered) {
		for (const row of rows) {
			if (row.language === preferred && typeof row.content === "string") {
				return { language: preferred, content: row.content }
			}
		}
	}
	return null
}

function listAvailableKeys(db: DatabaseSyncInstance): string[] {
	const rows = db
		.prepare("SELECT DISTINCT prompt_key FROM prompts ORDER BY prompt_key")
		.all() as Record<string, unknown>[]
	return rows.map((row) => row.prompt_key).filter((k): k is string => typeof k === "string")
}

export function lookupWstPrompt(cwd: string, key: string, lang: Language): LookupWstPromptResult {
	const dbPath = resolve(resolveWikiDbPath(cwd))
	try {
		const db = openWikiDb(dbPath)
		const rows = db
			.prepare(
				"SELECT language, content FROM prompts WHERE prompt_key = ? ORDER BY is_public DESC, updated_at DESC",
			)
			.all(key) as Record<string, unknown>[]
		const picked = pickRow(rows, lang)
		if (picked) return { found: true, prompt_key: key, ...picked, source: dbPath }
		return { found: false, reason: "missing_key", available_keys: listAvailableKeys(db) }
	} catch {
		return dbUnavailable()
	}
}
