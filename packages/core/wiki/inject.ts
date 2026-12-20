import { errorMessage } from "../i18n/index.ts"
import {
	createRerankBudget,
	dbMtimeMs,
	getCachedWikiResult,
	setCachedWikiResult,
	wikiCacheKey,
} from "./cache.ts"
import { type InjectWikiOptions, type WikiInjection, WRITER_TABLES } from "./context.ts"
import { resolveWikiDbPath } from "./db.ts"
import type { WikiResult, WikiTable } from "./schema.ts"
export type WikiSearcher = (
	query: string,
	options: { tables?: readonly WikiTable[]; topN?: number; rerank?: boolean },
) => Promise<WikiResult>

export async function injectWikiReferencesCore(
	cwd: string,
	query: string,
	options: InjectWikiOptions,
	search: WikiSearcher,
): Promise<WikiInjection> {
	const lang = options.language ?? "en"
	const trimmed = query.trim()
	if (trimmed.length === 0) return { wikiReferences: null, wikiWarning: null }
	const degraded = (detail: string): WikiInjection => ({
		wikiReferences: null,
		wikiWarning: errorMessage(lang, "wiki_packet_degraded", detail),
	})
	const tables = options.tables ?? WRITER_TABLES
	const topN = options.topN ?? 5
	try {
		const dbPath = resolveWikiDbPath(cwd)
		const mtime = dbMtimeMs(dbPath)
		if (mtime === null) return degraded(`wiki DB not found: ${dbPath}`)
		const wantRerank = options.rerank ?? false
		const key = wikiCacheKey(trimmed, tables, topN, dbPath, wantRerank)
		const cached = getCachedWikiResult(key, mtime)
		if (cached) return { wikiReferences: cached, wikiWarning: null }
		let rerank = false
		let warning: string | null = null
		if (wantRerank) {
			rerank = createRerankBudget().tryConsume()
			if (!rerank) warning = errorMessage(lang, "wiki_rerank_budget")
		}
		const result = await search(trimmed, { tables, topN, rerank })
		setCachedWikiResult(key, mtime, result)
		return { wikiReferences: result, wikiWarning: warning }
	} catch (err) {
		return degraded((err as Error).message)
	}
}
