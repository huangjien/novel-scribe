/** Cosine-vector rerank helper (ADR-0012 Q30/Q31). */

import type { DatabaseSync } from "node:sqlite"
import { languageColumnFor, snippetColumnFor, summaryColumnFor, titleColumnFor } from "./fts.ts"
import type { WikiCandidate, WikiTable } from "./schema.ts"

const VOCAB_SIZE = 32

export function textToVector(text: string): number[] {
	const vec = new Array<number>(VOCAB_SIZE).fill(0)
	for (const word of text.toLowerCase().split(/\W+/)) {
		if (word.length < 3) continue
		let hash = 0
		for (let i = 0; i < word.length; i++) hash = (hash * 31 + word.charCodeAt(i)) >>> 0
		const idx = hash % VOCAB_SIZE
		vec[idx] = (vec[idx] ?? 0) + 1
	}
	const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0))
	if (norm === 0) return vec
	return vec.map((v) => v / norm)
}

type CandidateFields = Omit<WikiCandidate, "table" | "bm25">
type RawEmbeddingRow = CandidateFields & { readonly embedding: string | null }
type CachedEmbeddingRow = CandidateFields & { readonly vec: Float32Array }
type Entry = { readonly signature: string; readonly rows: readonly CachedEmbeddingRow[] }
type DbState = { readonly has: Map<WikiTable, boolean>; readonly rows: Map<WikiTable, Entry> }

const dbStates = new WeakMap<DatabaseSync, DbState>()

function stateFor(db: DatabaseSync): DbState {
	let state = dbStates.get(db)
	if (!state) {
		state = { has: new Map(), rows: new Map() }
		dbStates.set(db, state)
	}
	return state
}

function tableHasEmbedding(db: DatabaseSync, table: WikiTable): boolean {
	const state = stateFor(db)
	const cached = state.has.get(table)
	if (cached !== undefined) return cached
	const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
	const has = columns.some((c) => c.name === "embedding")
	state.has.set(table, has)
	return has
}

function tableSignature(db: DatabaseSync, table: WikiTable): string {
	const row = db
		.prepare(
			`SELECT COUNT(*) AS n, COALESCE(MAX(rowid), 0) AS m FROM ${table} WHERE embedding IS NOT NULL AND embedding != ''`,
		)
		.get() as { n: number; m: number }
	return `${row.n}:${row.m}`
}

function loadEmbeddings(db: DatabaseSync, table: WikiTable): readonly CachedEmbeddingRow[] {
	if (!tableHasEmbedding(db, table)) return []
	const perDb = stateFor(db).rows
	const signature = tableSignature(db, table)
	const cached = perDb.get(table)
	if (cached && cached.signature === signature) return cached.rows
	const rows = db
		.prepare(
			`SELECT id, ${titleColumnFor(table)} AS title, ${summaryColumnFor(table)} AS summary, ${snippetColumnFor(table)} AS snippet, ${languageColumnFor(table)} AS language, embedding FROM ${table} WHERE embedding IS NOT NULL AND embedding != ''`,
		)
		.all() as unknown as RawEmbeddingRow[]
	const parsed: CachedEmbeddingRow[] = []
	for (const row of rows) {
		if (!row.embedding) continue
		const vec = parseEmbedding(row.embedding)
		if (!vec || vec.length === 0) continue
		parsed.push({
			id: row.id,
			title: row.title ?? "",
			summary: row.summary ?? "",
			snippet: row.snippet ?? "",
			language: row.language ?? "",
			vec: Float32Array.from(vec),
		})
	}
	perDb.set(table, { signature, rows: parsed })
	return parsed
}

function searchWithVector(
	db: DatabaseSync,
	table: WikiTable,
	queryVec: Float32Array,
	limit: number,
): readonly WikiCandidate[] {
	const rows = loadEmbeddings(db, table)
	if (rows.length === 0) return []
	const scored = rows.map((row) => {
		let dot = 0
		const len = Math.min(queryVec.length, row.vec.length)
		for (let i = 0; i < len; i++) dot += (queryVec[i] ?? 0) * (row.vec[i] ?? 0)
		return { row, score: dot }
	})
	scored.sort((a, b) => b.score - a.score)
	return scored.slice(0, limit).map(({ row, score }) => ({
		table,
		id: row.id,
		title: row.title,
		summary: row.summary,
		snippet: row.snippet,
		language: row.language,
		bm25: score,
	}))
}

export function vectorSearchAll(
	db: DatabaseSync,
	query: string,
	tables: readonly WikiTable[],
	perTableLimit: number,
): readonly WikiCandidate[] {
	const raw = textToVector(query)
	if (raw.every((v) => v === 0)) return []
	const queryVec = Float32Array.from(raw)
	const out = tables.flatMap((table) => searchWithVector(db, table, queryVec, perTableLimit))
	out.sort((a, b) => b.bm25 - a.bm25)
	return out
}

function parseEmbedding(raw: string): number[] | null {
	try {
		const parsed: unknown = JSON.parse(raw)
		if (!Array.isArray(parsed)) return null
		if (!parsed.every((v: unknown): v is number => typeof v === "number" && Number.isFinite(v))) {
			return null
		}
		return parsed
	} catch {
		return null
	}
}
