/** LLM Wiki — FTS5 BM25 candidate retrieval (ADR-0006 §4 step 1). */

import type { DatabaseSync, StatementSync } from "node:sqlite"
import { ftsColumnsFor } from "./db.ts"
import type { WikiCandidate, WikiTable } from "./schema.ts"

export function buildFtsQuery(rawQuery: string): string {
	const tokens = rawQuery
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.map((t) => t.replace(/"/g, '""'))
	return tokens.length === 0 ? "" : tokens.map((t) => `"${t}"*`).join(" ")
}

const COLUMNS: Record<WikiTable, readonly [string, string, string, string]> = {
	story_lines: ["title", "description", "content", "language"],
	character_templates: ["title", "character_summaries", "character_synopses", "language_code"],
	scene_templates: ["title", "scene_summaries", "scene_synopses", "language_code"],
	writing_patterns: ["title", "description", "content", "language"],
	prompts: ["prompt_key", "content", "content", "language"],
}

export const titleColumnFor = (table: WikiTable): string => COLUMNS[table][0] ?? "title"
export const summaryColumnFor = (table: WikiTable): string => COLUMNS[table][1] ?? "description"
export const snippetColumnFor = (table: WikiTable): string => COLUMNS[table][2] ?? "content"
export const languageColumnFor = (table: WikiTable): string => COLUMNS[table][3] ?? "language"

const preparedStatements = new WeakMap<DatabaseSync, Map<WikiTable, StatementSync>>()

function ftsStatementFor(db: DatabaseSync, table: WikiTable): StatementSync {
	let perDb = preparedStatements.get(db)
	if (!perDb) {
		perDb = new Map()
		preparedStatements.set(db, perDb)
	}
	const existing = perDb.get(table)
	if (existing) return existing
	const fts = `${table}_fts`
	const sql = `SELECT b.id AS id, b.${titleColumnFor(table)} AS title, COALESCE(substr(b.${summaryColumnFor(table)}, 1, 240), '') AS summary, COALESCE(substr(b.${snippetColumnFor(table)}, 1, 320), '') AS snippet, COALESCE(b.${languageColumnFor(table)}, '') AS language, bm25(${fts}) AS bm25 FROM ${fts} f JOIN ${table} b ON b.rowid = f.rowid WHERE ${fts} MATCH ? ORDER BY bm25(${fts}) ASC LIMIT ?`
	const stmt = db.prepare(sql)
	perDb.set(table, stmt)
	return stmt
}

type FtsRow = Omit<WikiCandidate, "table">

export function ftsSearch(
	db: DatabaseSync,
	table: WikiTable,
	query: string,
	limit: number,
): readonly WikiCandidate[] {
	const ftsQuery = buildFtsQuery(query)
	if (!ftsQuery) return []
	const rows = ftsStatementFor(db, table).all(ftsQuery, limit) as unknown as FtsRow[]
	return rows.map((r) => ({ table, ...r }))
}

export function ftsSearchAll(
	db: DatabaseSync,
	query: string,
	tables: readonly WikiTable[],
	perTableLimit: number,
): readonly WikiCandidate[] {
	const out = tables.flatMap((table) => ftsSearch(db, table, query, perTableLimit))
	out.sort((a, b) => a.bm25 - b.bm25)
	return out
}

export const wikiTableFtsColumns = (table: WikiTable): readonly string[] => ftsColumnsFor(table)
