/**
 * Beats pi tool wrapper (`delegate_to_beats`). Per design §4.3 / ADR-0014.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type BeatsRunResult, runNovelBeats } from "../stages/beats.ts"
import { formatRunSummary, registerStageTool } from "./common.ts"

export function registerBeatsTool(pi: ExtensionAPI): void {
	registerStageTool(pi, {
		name: "delegate_to_beats",
		parameters: Type.Object({
			chapter: Type.Optional(
				Type.Number({
					description: "Single chapter number to write a beat sheet for (positive integer).",
				}),
			),
			chapters: Type.Optional(
				Type.Number({ description: "Write beat sheets for chapters 1..N (1-8). Default 1." }),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async run(ctx, rawParams, signal) {
			const params = rawParams as { chapter?: number; chapters?: number; language?: Language }
			const lang = resolveLanguage(ctx, { flag: params.language, cwd: ctx.cwd })
			const result = await runNovelBeats(ctx, {
				chapter: params.chapter,
				chapters: params.chapters,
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
	const lines = result.artifacts.map((artifact) => `- ${artifact.outcome}: ${artifact.artifact}`)
	return formatRunSummary(
		lang,
		{
			en: `Beats run complete (language=${result.language}, status=${result.status}).`,
			zh: `拍表运行完成（语言：${result.language}，状态：${result.status}）。`,
		},
		lines,
	)
}
