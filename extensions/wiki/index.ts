/** LLM Wiki — public entry point (ADR-0006 §1). */

import type { Model } from "@earendil-works/pi-ai"
import type { ExtensionContext, ModelRegistry } from "@earendil-works/pi-coding-agent"
import { openWikiDb, resolveWikiDbPath } from "./db.ts"
import { ftsSearchAll } from "./fts.ts"
import { rerankWithLLM } from "./rerank.ts"
import {
	DEFAULT_PER_TABLE_LIMIT,
	DEFAULT_TABLES,
	DEFAULT_TOP_N,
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

export async function searchWiki(
	ctx: ExtensionContext,
	query: string,
	options: SearchWikiOptions = {},
): Promise<WikiResult> {
	const trimmed = query.trim()
	if (trimmed.length === 0) return { query: trimmed, candidates: [], picks: [], reranked: false }
	const tables = options.tables ?? DEFAULT_TABLES
	const topN = clamp(options.topN ?? DEFAULT_TOP_N, 1, 20)
	const rerank = options.rerank ?? false
	const perTableLimit = options.perTableLimit ?? Math.max(DEFAULT_PER_TABLE_LIMIT, topN * 3)
	const db = openWikiDb(resolveWikiDbPath(ctx.cwd))
	const raw = [
		...ftsSearchAll(db, trimmed, tables, perTableLimit),
		...vectorSearchAll(db, trimmed, tables, perTableLimit),
	]
	const seen = new Set<string>()
	const candidates = raw.filter((c) => {
		const key = `${c.table}\u0000${c.id}`
		return !seen.has(key) && Boolean(seen.add(key))
	})
	if (!rerank) {
		const top = candidates.slice(0, topN)
		return {
			query: trimmed,
			candidates: top,
			picks: top.map((c) => ({ table: c.table, id: c.id, rationale: `bm25=${c.bm25.toFixed(3)}` })),
			reranked: false,
		}
	}
	if (!ctx.model) {
		throw new Error(
			"wiki rerank requires an active model; pass options.modelId or run inside a pi session with a model bound.",
		)
	}
	const picks = await rerankWithLLM(
		ctx.modelRegistry as ModelRegistry,
		ctx.model as Model<never>,
		trimmed,
		candidates,
		topN,
	)
	return { query: trimmed, candidates, picks, reranked: true }
}

function clamp(n: number, lo: number, hi: number): number {
	if (Number.isNaN(n)) return lo
	return Math.min(hi, Math.max(lo, n))
}

export { openWikiDb, resolveWikiDbPath } from "./db.ts"
export { buildFtsQuery, ftsSearch, ftsSearchAll } from "./fts.ts"
export type { LookupWstPromptResult } from "./prompt.ts"
export { lookupWstPrompt } from "./prompt.ts"
export { buildRerankPrompt, parseRerankResponse, rerankWithLLM } from "./rerank.ts"
export type {
	RerankLLMResponse,
	WikiCandidate,
	WikiItem,
	WikiPick,
	WikiResult,
	WikiTable,
} from "./schema.ts"
export { DEFAULT_PER_TABLE_LIMIT, DEFAULT_TABLES, DEFAULT_TOP_N, WIKI_TABLES } from "./schema.ts"
