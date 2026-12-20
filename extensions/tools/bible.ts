/**
 * Story-bible pi tool wrapper (`delegate_to_bible`). Per ADR-0014 §1.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type BibleRunResult, type BibleStageName, runNovelBible } from "../stages/bible.ts"
import { formatRunSummary, registerStageTool } from "./common.ts"

export function registerBibleTool(pi: ExtensionAPI): void {
	registerStageTool(pi, {
		name: "delegate_to_bible",
		parameters: Type.Object({
			stages: Type.Optional(
				Type.Array(
					Type.Union([Type.Literal("world"), Type.Literal("politics"), Type.Literal("characters")]),
					{ description: "Subset of bible stages to run (default: all three in canonical order)." },
				),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async run(ctx, rawParams, signal) {
			const params = rawParams as { stages?: readonly BibleStageName[]; language?: Language }
			const lang = resolveLanguage(ctx, { flag: params.language, cwd: ctx.cwd })
			const result = await runNovelBible(ctx, {
				stages: params.stages,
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
	const lines = result.stages.map(
		(stage) => `- ${stage.stage}: ${stage.status} (${stage.artifacts.length} artifact(s))`,
	)
	lines.push(
		result.worldTruth
			? `- world-truth: ${result.worldTruth.outcome} — ${result.worldTruth.artifact}`
			: "- world-truth: (not generated)",
	)
	return formatRunSummary(
		lang,
		{
			en: `Bible run complete (language=${result.language}).`,
			zh: `圣经运行完成（语言：${result.language}）。`,
		},
		lines,
	)
}
