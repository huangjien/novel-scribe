/**
 * Beats pi tool wrapper. Per design §4.3 / ADR-0014.
 *
 * Registers `delegate_to_beats` so the Director can author chapter beat
 * sheets (`story/beats/chapter-NNNN.md`). Errors propagate (tool
 * convention).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { type BeatsRunResult, runNovelBeats } from "../stages/beats.ts"

export function registerBeatsTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "delegate_to_beats",
		label: toolStrings(DEFAULT_LANGUAGE, "delegate_to_beats").label,
		description: toolStrings(DEFAULT_LANGUAGE, "delegate_to_beats").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "delegate_to_beats").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "delegate_to_beats").promptGuidelines],
		parameters: Type.Object({
			chapter: Type.Optional(
				Type.Number({
					description: "Single chapter number to write a beat sheet for (positive integer).",
				}),
			),
			chapters: Type.Optional(
				Type.Number({
					description: "Write beat sheets for chapters 1..N (1-8). Default 1.",
				}),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const p = params as { chapter?: number; chapters?: number; language?: Language }
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = await runNovelBeats(ctx, {
				chapter: p.chapter,
				chapters: p.chapters,
				language: lang,
				signal,
			})
			return {
				content: [{ type: "text", text: formatBeatsSummary(result, lang) }],
				details: result,
			}
		},
	})
}

function formatBeatsSummary(result: BeatsRunResult, lang: Language): string {
	const artifactLines = result.artifacts.map(
		(artifact) => `- ${artifact.outcome}: ${artifact.artifact}`,
	)
	if (lang === "zh") {
		return [
			`拍表运行完成（语言：${result.language}，状态：${result.status}）。`,
			...artifactLines,
		].join("\n")
	}
	return [
		`Beats run complete (language=${result.language}, status=${result.status}).`,
		...artifactLines,
	].join("\n")
}
