/**
 * Story-bible pi tool wrapper. Per ADR-0014 §1.
 *
 * Registers `delegate_to_bible` so the Director can author the world /
 * politics / characters bible stages. Errors propagate (tool convention).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { type BibleRunResult, type BibleStageName, runNovelBible } from "../stages/bible.ts"

export function registerBibleTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "delegate_to_bible",
		label: toolStrings(DEFAULT_LANGUAGE, "delegate_to_bible").label,
		description: toolStrings(DEFAULT_LANGUAGE, "delegate_to_bible").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "delegate_to_bible").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "delegate_to_bible").promptGuidelines],
		parameters: Type.Object({
			stages: Type.Optional(
				Type.Array(
					Type.Union([Type.Literal("world"), Type.Literal("politics"), Type.Literal("characters")]),
					{
						description: "Subset of bible stages to run (default: all three in canonical order).",
					},
				),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const p = params as { stages?: readonly BibleStageName[]; language?: Language }
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = await runNovelBible(ctx, {
				stages: p.stages,
				language: lang,
				signal,
			})
			return {
				content: [{ type: "text", text: formatBibleSummary(result, lang) }],
				details: result,
			}
		},
	})
}

function formatBibleSummary(result: BibleRunResult, lang: Language): string {
	const stageLines = result.stages.map(
		(stage) => `- ${stage.stage}: ${stage.status} (${stage.artifacts.length} artifact(s))`,
	)
	const truthLine = result.worldTruth
		? `- world-truth: ${result.worldTruth.outcome} — ${result.worldTruth.artifact}`
		: "- world-truth: (not generated)"
	if (lang === "zh") {
		return [`圣经运行完成（语言：${result.language}）。`, ...stageLines, truthLine].join("\n")
	}
	return [`Bible run complete (language=${result.language}).`, ...stageLines, truthLine].join("\n")
}
