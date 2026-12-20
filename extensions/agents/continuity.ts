/**
 * Continuity agent. Per ADR-0005, this is one of the 5 pre-declared
 * agents. Wired end-to-end in Phase 4 (read-side). Phase 5 will add
 * canon_propose / write-side.
 *
 * Continuity's two modes (Q3 worldview):
 *   - **Inspect / investigate** (read-only): questions about reader
 *     knowledge, character beliefs, scene facts, divergences.
 *   - **Refresh** (mutating, Phase 5+): re-derives beliefs from prose
 *     and writes `state/character-beliefs.yaml` overrides.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import {
	deriveCharacterKnowledgeAt,
	deriveReaderKnowledgeAt,
	findArcStageDivergences,
	findDivergences,
	listApprovedChapters,
} from "../novel/continuity.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

type Mode = "inspect" | "investigate" | "refresh"

export function registerContinuityAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "delegate_to_continuity",
		label: toolStrings(DEFAULT_LANGUAGE, "delegate_to_continuity").label,
		description: toolStrings(DEFAULT_LANGUAGE, "delegate_to_continuity").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "delegate_to_continuity").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "delegate_to_continuity").promptGuidelines],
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
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const p = params as {
				query: string
				mode?: Mode
				character?: string
				chapter_index?: number
				language?: Language
			}
			const novelRepo = resolveNovelRepo(ctx.cwd).path
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const mode = p.mode ?? inferMode(p.query)
			const chapterIndex = p.chapter_index ?? Number.POSITIVE_INFINITY
			const character = p.character ?? extractCharacterId(p.query)

			let summary: string
			switch (mode) {
				case "inspect":
					summary = handleInspect(novelRepo, character, chapterIndex, p.query, lang)
					break
				case "investigate":
					summary = handleInvestigate(novelRepo, chapterIndex, lang)
					break
				case "refresh": {
					const { refreshCharacterBeliefs } = await import("../novel/continuity-refresh.ts")
					const result = refreshCharacterBeliefs(novelRepo, { language: lang })
					const filterNote = result.languageFilter
						? lang === "zh"
							? `（仅含 ${result.languageFilter} 章节：匹配 ${result.chapterStats.matched} 章，跳过 ${result.chapterStats.skipped} 章）`
							: ` (filtered to ${result.languageFilter}: matched ${result.chapterStats.matched} chapter(s), skipped ${result.chapterStats.skipped})`
						: ""
					summary =
						lang === "zh"
							? `已刷新人物信念：${result.derivedCharacters.length} 个人物，匹配 ${result.chapterStats.matched} 个已批准章节${filterNote}。已写入：${result.outputPath}。`
							: `Refreshed character beliefs: ${result.derivedCharacters.length} character(s), matched ${result.chapterStats.matched} approved chapter(s)${filterNote}. Wrote: ${result.outputPath}.`
					break
				}
			}

			return {
				content: [{ type: "text", text: summary }],
				details: {
					mode,
					character,
					chapterIndex,
					language: lang,
				},
			}
		},
	})
}

function inferMode(query: string): Mode {
	const lower = query.toLowerCase()
	if (lower.includes("contradict") || lower.includes("consistent") || lower.includes("why did")) {
		return "investigate"
	}
	return "inspect"
}

function extractCharacterId(query: string): string | undefined {
	const m = /\b(?:what does|does|do)\s+([a-z][a-z0-9_-]{1,30})\s+(?:know|believe)\b/i.exec(query)
	if (m?.[1]) return m[1]
	const m2 = /\b([a-z][a-z0-9_-]{1,30})'s\s+(?:beliefs?|knowledge)\b/i.exec(query)
	if (m2?.[1]) return m2[1]
	return undefined
}

function handleInspect(
	novelRepo: string,
	character: string | undefined,
	chapterIndex: number,
	_query: string,
	lang: Language,
): string {
	const approved = listApprovedChapters(novelRepo)
	if (approved.length === 0) {
		return lang === "zh"
			? `在 ${novelRepo} 中未找到已批准章节。`
			: `No approved chapters found in ${novelRepo}.`
	}
	if (character) {
		const knowledge = deriveCharacterKnowledgeAt(novelRepo, chapterIndex, character)
		const chStr = Number.isFinite(chapterIndex) ? String(chapterIndex) : "?"
		return lang === "zh"
			? `${character} 通过前 ${chStr} 章见证了 ${knowledge.length} 个场景事实：${knowledge.join("、") || "（无）"}。`
			: `${character} has witnessed ${knowledge.length} scene-fact(s) through chapter ${chStr}: ${knowledge.join(", ") || "(none)"}.`
	}
	const reader = deriveReaderKnowledgeAt(novelRepo, chapterIndex)
	return lang === "zh"
		? `读者通过 ${approved.length} 个已批准章节得知 ${reader.length} 个场景事实：${reader.join("、") || "（无）"}。`
		: `Reader knows ${reader.length} scene-fact(s) across ${approved.length} approved chapters: ${reader.join(", ") || "(none)"}.`
}

function handleInvestigate(novelRepo: string, chapterIndex: number, lang: Language): string {
	const divergences = findDivergences(novelRepo, chapterIndex)
	const arcDivergences = findArcStageDivergences(novelRepo, chapterIndex)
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
