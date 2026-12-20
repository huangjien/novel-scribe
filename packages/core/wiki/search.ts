import { openWikiDb } from "./db.ts"
import { ftsSearchAll } from "./fts.ts"
import {
	DEFAULT_PER_TABLE_LIMIT,
	DEFAULT_TABLES,
	DEFAULT_TOP_N,
	type WikiCandidate,
	type WikiPick,
	type WikiResult,
	type WikiTable,
} from "./schema.ts"
import { vectorSearchAll } from "./vector.ts"

export interface SearchWikiOptions {
	readonly tables?: readonly WikiTable[]
	readonly topN?: number
	readonly rerank?: boolean
	readonly perTableLimit?: number
}

export type WikiReranker = (
	query: string,
	candidates: readonly WikiCandidate[],
	topN: number,
) => Promise<readonly WikiPick[]>

export async function searchWikiCore(
	dbPath: string,
	query: string,
	options: SearchWikiOptions = {},
	rerankFn?: WikiReranker,
): Promise<WikiResult> {
	const trimmed = query.trim()
	if (trimmed.length === 0) return { query: trimmed, candidates: [], picks: [], reranked: false }
	const tables = options.tables ?? DEFAULT_TABLES
	const topN = clamp(options.topN ?? DEFAULT_TOP_N, 1, 20)
	const rerank = options.rerank ?? false
	const perTableLimit = options.perTableLimit ?? Math.max(DEFAULT_PER_TABLE_LIMIT, topN * 3)
	const db = openWikiDb(dbPath)
	const raw = [
		...ftsSearchAll(db, trimmed, tables, perTableLimit),
		...vectorSearchAll(db, trimmed, tables, perTableLimit),
	]
	const seen = new Set<string>()
	const candidates = raw.filter((candidate) => {
		const key = `${candidate.table}\u0000${candidate.id}`
		return !seen.has(key) && Boolean(seen.add(key))
	})
	if (!rerank) {
		const top = candidates.slice(0, topN)
		return {
			query: trimmed,
			candidates: top,
			picks: top.map((candidate) => ({
				table: candidate.table,
				id: candidate.id,
				rationale: `bm25=${candidate.bm25.toFixed(3)}`,
			})),
			reranked: false,
		}
	}
	if (!rerankFn) throw new Error("wiki rerank requested without a rerank adapter")
	const picks = await rerankFn(trimmed, candidates, topN)
	return { query: trimmed, candidates, picks, reranked: true }
}

function clamp(n: number, lo: number, hi: number): number {
	if (Number.isNaN(n)) return lo
	return Math.min(hi, Math.max(lo, n))
}
