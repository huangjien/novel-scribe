/**
 * LLM Wiki — wst `prompts` table lookup. Per ADR-0014 §2 (Q40).
 *
 * `lookupWstPrompt(cwd, promptKey, language)` resolves the wiki DB,
 * reads the bilingual prompt row for `promptKey`, and degrades softly:
 * a missing key or unavailable DB returns a structured miss instead of
 * throwing.
 */

import { resolve } from "node:path"
import type { Language } from "../i18n/language.ts"
import { type DatabaseSyncInstance, openWikiDb, resolveWikiDbPath } from "./db.ts"

export type LookupWstPromptResult =
	| {
			found: true
			prompt_key: string
			language: Language
			content: string
			source: string
	  }
	| {
			found: false
			reason: "missing_key" | "db_unavailable"
			available_keys: readonly string[]
	  }

function dbUnavailable(): LookupWstPromptResult {
	return { found: false, reason: "db_unavailable", available_keys: [] }
}

function pickRow(
	rows: readonly Record<string, unknown>[],
	language: Language,
): { language: Language; content: string } | null {
	const ordered: Language[] = language === "zh" ? ["zh", "en"] : ["en", "zh"]
	for (const preferred of ordered) {
		for (const row of rows) {
			const rowLang = row.language
			const content = row.content
			if (rowLang === preferred && typeof content === "string") {
				return { language: preferred, content }
			}
		}
	}
	return null
}

function listAvailableKeys(db: DatabaseSyncInstance): string[] {
	const rows = db
		.prepare("SELECT DISTINCT prompt_key FROM prompts ORDER BY prompt_key")
		.all() as Record<string, unknown>[]
	const keys: string[] = []
	for (const row of rows) {
		if (typeof row.prompt_key === "string") keys.push(row.prompt_key)
	}
	return keys
}

export function lookupWstPrompt(
	cwd: string,
	promptKey: string,
	language: Language,
): LookupWstPromptResult {
	const dbPath = resolve(resolveWikiDbPath(cwd))
	let db: DatabaseSyncInstance
	try {
		db = openWikiDb(dbPath)
	} catch {
		return dbUnavailable()
	}

	try {
		const rows = db
			.prepare(
				"SELECT language, content FROM prompts WHERE prompt_key = ? ORDER BY is_public DESC, updated_at DESC",
			)
			.all(promptKey) as Record<string, unknown>[]
		const picked = pickRow(rows, language)
		if (picked) {
			return {
				found: true,
				prompt_key: promptKey,
				language: picked.language,
				content: picked.content,
				source: dbPath,
			}
		}
		return {
			found: false,
			reason: "missing_key",
			available_keys: listAvailableKeys(db),
		}
	} catch {
		return dbUnavailable()
	}
}
