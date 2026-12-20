/** LLM Wiki — `wiki_search` tool wrapper (ADR-0006 §2). */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { DEFAULT_TABLES, DEFAULT_TOP_N, searchWiki, WIKI_TABLES } from "../wiki/index.ts"

type WikiTable = (typeof WIKI_TABLES)[number]

export function registerWikiSearchTool(pi: ExtensionAPI): void {
	const strings = toolStrings(DEFAULT_LANGUAGE, "wiki_search")
	pi.registerTool({
		name: "wiki_search",
		label: strings.label,
		description: strings.description,
		promptSnippet: strings.promptSnippet,
		promptGuidelines: [...strings.promptGuidelines],
		parameters: Type.Object({
			query: Type.String({
				description: "Chapter plan, character concept, or scene intent (1+ sentence).",
			}),
			tables: Type.Optional(
				Type.Array(Type.Union(WIKI_TABLES.map((t) => Type.Literal(t))), {
					description: "Restrict the search to these tables. Default: all 5.",
				}),
			),
			topN: Type.Optional(
				Type.Number({
					minimum: 1,
					maximum: 20,
					description: `How many picks to return. Default: ${DEFAULT_TOP_N}.`,
				}),
			),
			rerank: Type.Optional(
				Type.Boolean({ description: "Run LLM rerank on top candidates. Default: false." }),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const p = params as {
				query: string
				tables?: readonly WikiTable[]
				topN?: number
				rerank?: boolean
				language?: Language
			}
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const tables = (
				p.tables && p.tables.length > 0 ? p.tables : DEFAULT_TABLES
			) as readonly WikiTable[]
			const result = await searchWiki(ctx, p.query, {
				tables,
				topN: p.topN ?? DEFAULT_TOP_N,
				rerank: p.rerank ?? false,
			})
			return {
				content: [{ type: "text", text: formatWikiResult(result, lang) }],
				details: {
					query: result.query,
					picks: result.picks,
					candidates: result.candidates,
					reranked: result.reranked,
				},
			}
		},
	})
}

function formatWikiResult(result: Awaited<ReturnType<typeof searchWiki>>, lang: Language): string {
	const zh = lang === "zh"
	const pickLines = result.picks
		.map((pick) => `- [${pick.table}] id=${pick.id} — ${pick.rationale}`)
		.join("\n")
	const candidateLines = result.candidates
		.slice(0, 10)
		.map((c) => `- [${c.table}] ${c.title} (bm25=${c.bm25.toFixed(3)})`)
		.join("\n")
	const heading = zh ? "维基检索" : "wiki_search"
	const none = zh ? "（无）" : "(none)"
	const summary = zh
		? `${heading}：针对「${result.query}」共 ${result.picks.length} 个选择（${result.reranked ? "已重排" : "未重排"}）。`
		: `${heading}: ${result.picks.length} pick(s) for "${result.query}" (reranked=${result.reranked}).`
	return [
		summary,
		"",
		zh ? "挑选结果：" : "Picks:",
		pickLines || none,
		"",
		zh ? "热门候选：" : "Top candidates:",
		candidateLines || none,
	].join("\n")
}
