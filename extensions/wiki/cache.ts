/** LLM Wiki — session-scoped rerank cache + budget (ADR-0008 §5, Q23). */

import { statSync } from "node:fs"
import type { WikiResult, WikiTable } from "./schema.ts"

export const RERANK_BUDGET_PER_ASSEMBLY = 3
type CacheEntry = { readonly dbMtimeMs: number; readonly result: WikiResult }
const cache = new Map<string, CacheEntry>()

export function dbMtimeMs(dbPath: string): number | null {
	try {
		return statSync(dbPath).mtimeMs
	} catch {
		return null
	}
}

export function wikiCacheKey(
	query: string,
	tables: readonly WikiTable[],
	topN: number,
	dbPath: string,
	rerank = false,
): string {
	return JSON.stringify({ query, tables: [...tables].sort(), topN, dbPath, rerank })
}

export function getCachedWikiResult(key: string, currentMtimeMs: number): WikiResult | null {
	const entry = cache.get(key)
	if (!entry) return null
	if (entry.dbMtimeMs === currentMtimeMs) return entry.result
	cache.delete(key)
	return null
}

export function setCachedWikiResult(key: string, mtimeMs: number, result: WikiResult): void {
	cache.set(key, { dbMtimeMs: mtimeMs, result })
}

export const clearWikiCache = (): void => cache.clear()

export type RerankBudget = { tryConsume(): boolean; remaining(): number }

export function createRerankBudget(max: number = RERANK_BUDGET_PER_ASSEMBLY): RerankBudget {
	let used = 0
	return {
		tryConsume() {
			if (used >= max) return false
			used++
			return true
		},
		remaining() {
			return max - used
		},
	}
}
