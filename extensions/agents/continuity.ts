import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import * as continuity from "../novel/continuity.ts"
import { type RefreshResult, refreshCharacterBeliefs } from "../novel/continuity-refresh.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { languageParam, textResult, toolMeta } from "./common.ts"
import { emitAgentStep } from "./reporting.ts"

type Mode = "inspect" | "investigate" | "refresh"
interface ContinuityParams {
	query: string
	mode?: Mode
	character?: string
	chapter_index?: number
	language?: Language
}
export function registerContinuityAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...toolMeta("delegate_to_continuity"),
		parameters: Type.Object({
			query: Type.String({ description: "What to check or inspect." }),
			mode: Type.Optional(
				Type.Union([Type.Literal("inspect"), Type.Literal("investigate"), Type.Literal("refresh")]),
			),
			character: Type.Optional(
				Type.String({ description: "Character id when querying character knowledge." }),
			),
			chapter_index: Type.Optional(
				Type.Number({ description: "Limit derivation to chapters ≤ N. Defaults to all approved." }),
			),
			language: languageParam(),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const p = params as ContinuityParams
			const novelRepo = resolveNovelRepo(ctx.cwd).path
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const mode =
				p.mode ??
				(/contradict|consistent|why did/.test(p.query.toLowerCase()) ? "investigate" : "inspect")
			const chapterIndex = p.chapter_index ?? Number.POSITIVE_INFINITY
			const m =
				/\b(?:(?:what does|does|do)\s+([a-z][a-z0-9_-]{1,30})\s+(?:know|believe)|([a-z][a-z0-9_-]{1,30})'s\s+(?:beliefs?|knowledge))\b/i.exec(
					p.query,
				)
			const character = p.character ?? m?.[1] ?? m?.[2]
			let summary: string
			if (mode === "inspect") {
				summary = handleInspect(novelRepo, character, chapterIndex, lang)
			} else if (mode === "investigate") {
				summary = handleInvestigate(novelRepo, chapterIndex, lang)
			} else {
				summary = describeRefresh(lang, refreshCharacterBeliefs(novelRepo, { language: lang }))
			}
			await emitAgentStep(ctx, {
				repoPath: novelRepo,
				step: "continuity",
				status: "ok",
				summary,
				artifacts:
					mode === "refresh" ? [{ path: "state/character-beliefs.yaml", kind: "yaml" }] : [],
				sections: [{ heading: mode, body: summary }],
				nextActions: mode === "refresh" ? ["/novel status rebuild"] : [],
			})
			return textResult(summary, { mode, character, chapterIndex, language: lang })
		},
	})
}
function handleInspect(
	novelRepo: string,
	character: string | undefined,
	chapterIndex: number,
	lang: Language,
): string {
	const approved = continuity.listApprovedChapters(novelRepo)
	if (approved.length === 0) {
		return lang === "zh"
			? `在 ${novelRepo} 中未找到已批准章节。`
			: `No approved chapters found in ${novelRepo}.`
	}
	if (character) {
		const knowledge = continuity.deriveCharacterKnowledgeAt(novelRepo, chapterIndex, character)
		const chStr = Number.isFinite(chapterIndex) ? String(chapterIndex) : "?"
		return lang === "zh"
			? `${character} 通过前 ${chStr} 章见证了 ${knowledge.length} 个场景事实：${knowledge.join("、") || "（无）"}。`
			: `${character} has witnessed ${knowledge.length} scene-fact(s) through chapter ${chStr}: ${knowledge.join(", ") || "(none)"}.`
	}
	const reader = continuity.deriveReaderKnowledgeAt(novelRepo, chapterIndex)
	return lang === "zh"
		? `读者通过 ${approved.length} 个已批准章节得知 ${reader.length} 个场景事实：${reader.join("、") || "（无）"}。`
		: `Reader knows ${reader.length} scene-fact(s) across ${approved.length} approved chapters: ${reader.join(", ") || "(none)"}.`
}
function handleInvestigate(novelRepo: string, chapterIndex: number, lang: Language): string {
	const divergences = continuity.findDivergences(novelRepo, chapterIndex)
	const arcDivergences = continuity.findArcStageDivergences(novelRepo, chapterIndex)
	const total = divergences.length + arcDivergences.length
	if (total === 0) {
		const scope = Number.isFinite(chapterIndex) ? `（至第 ${chapterIndex} 章）` : ""
		return lang === "zh"
			? `在已批准章节${scope}中未检测到矛盾。`
			: `No divergences detected between authored overrides and derived character knowledge${Number.isFinite(chapterIndex) ? ` through chapter ${chapterIndex}` : ""}.`
	}
	const lines = [
		...divergences.map(
			(d) => `- [${d.type}] ${d.character}: "${d.belief}" (at chapter ${d.at_chapter})`,
		),
		...arcDivergences.map(
			(d) =>
				`- [arc-stage] ${d.character}: plan stage "${d.plan_stage}" != arc.yaml stage "${d.arc_stage}" (chapter ${d.chapter ?? "?"})`,
		),
	]
	return lang === "zh"
		? `发现 ${total} 处矛盾：\n${lines.join("\n")}`
		: `Found ${total} divergence(s):\n${lines.join("\n")}`
}
function describeRefresh(lang: Language, result: RefreshResult): string {
	const filterNote = result.languageFilter
		? lang === "zh"
			? `（仅含 ${result.languageFilter} 章节：匹配 ${result.chapterStats.matched} 章，跳过 ${result.chapterStats.skipped} 章）`
			: ` (filtered to ${result.languageFilter}: matched ${result.chapterStats.matched} chapter(s), skipped ${result.chapterStats.skipped})`
		: ""
	return lang === "zh"
		? `已刷新人物信念：${result.derivedCharacters.length} 个人物，匹配 ${result.chapterStats.matched} 个已批准章节${filterNote}。已写入：${result.outputPath}。`
		: `Refreshed character beliefs: ${result.derivedCharacters.length} character(s), matched ${result.chapterStats.matched} approved chapter(s)${filterNote}. Wrote: ${result.outputPath}.`
}
