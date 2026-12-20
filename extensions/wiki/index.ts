import type { Model } from "@earendil-works/pi-ai"
import type { ExtensionContext, ModelRegistry } from "@earendil-works/pi-coding-agent"
import { type SearchWikiOptions, searchWikiCore } from "../../packages/core/wiki/search.ts"
import { resolveWikiDbPath } from "./db.ts"
import { rerankWithLLM } from "./rerank.ts"
import type { WikiResult } from "./schema.ts"

export async function searchWiki(
	ctx: ExtensionContext,
	query: string,
	options: SearchWikiOptions = {},
): Promise<WikiResult> {
	if (!(options.rerank ?? false)) {
		return searchWikiCore(resolveWikiDbPath(ctx.cwd), query, options)
	}
	if (!ctx.model) {
		throw new Error(
			"wiki rerank requires an active model; pass options.modelId or run inside a pi session with a model bound.",
		)
	}
	return searchWikiCore(resolveWikiDbPath(ctx.cwd), query, options, (trimmed, candidates, topN) =>
		rerankWithLLM(
			ctx.modelRegistry as ModelRegistry,
			ctx.model as Model<never>,
			trimmed,
			candidates,
			topN,
		),
	)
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
export type { SearchWikiOptions }
