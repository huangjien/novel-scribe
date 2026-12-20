/**
 * Shared helpers for deterministic corpus readers. Keeps DB access,
 * row coercion, and WikiResult assembly identical across stages.
 */

import type { Language } from "../i18n/language.ts"
import { type DatabaseSyncInstance, openWikiDb, resolveWikiDbPath } from "../wiki/db.ts"
import type { WikiCandidate, WikiPick, WikiResult, WikiTable } from "../wiki/schema.ts"

export interface StoryLineRow {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

export function openCorpusDb(cwd: string): DatabaseSyncInstance {
	return openWikiDb(resolveWikiDbPath(cwd))
}

export function tryReadDb<T>(cwd: string, read: (db: DatabaseSyncInstance) => T): T | null {
	try {
		return read(openCorpusDb(cwd))
	} catch {
		return null
	}
}

export function readRows(db: DatabaseSyncInstance, sql: string): Record<string, unknown>[] {
	return db.prepare(sql).all() as Record<string, unknown>[]
}

export function str(value: unknown): string {
	return typeof value === "string" ? value : ""
}

export function truncate(text: string, limit: number): string {
	return text.length > limit ? text.slice(0, limit) : text
}

export function trimmedStrings(values: readonly unknown[]): string[] {
	const out: string[] = []
	for (const value of values) {
		if (typeof value === "string" && value.trim().length > 0) out.push(value.trim())
	}
	return out
}

export function readStoryLines(db: DatabaseSyncInstance): StoryLineRow[] {
	return readRows(db, "SELECT id, title, content, language FROM story_lines ORDER BY rowid").map(
		(row) => ({
			id: str(row.id),
			title: str(row.title),
			content: str(row.content),
			language: str(row.language),
		}),
	)
}

export function filterByLanguage<T extends { readonly language: string }>(
	rows: readonly T[],
	lang: Language,
): T[] {
	const current = rows.filter((row) => row.language === lang)
	if (current.length > 0) return current
	const english = lang === "zh" ? rows.filter((row) => row.language === "en") : []
	return english.length > 0 ? english : [...rows]
}

export function toCandidate(
	table: WikiTable,
	id: string,
	title: string,
	summary: string,
	language = "",
): WikiCandidate {
	return {
		table,
		id,
		title,
		summary: truncate(summary, 600),
		snippet: "",
		language,
		bm25: 0,
	}
}

export function toPick(table: WikiTable, id: string, rationale: string): WikiPick {
	return { table, id, rationale }
}

export function wikiResult(
	query: string,
	candidates: WikiCandidate[],
	picks: WikiPick[],
): WikiResult {
	return { query, candidates, picks, reranked: false }
}
