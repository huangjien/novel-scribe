/**
 * Outline pi tool wrapper (`delegate_to_outline`). Per design §4.2 / ADR-0014.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type OutlineRunResult, runNovelOutline } from "../stages/outline.ts"
import { formatRunSummary, registerStageTool } from "./common.ts"

export function registerOutlineTool(pi: ExtensionAPI): void {
	registerStageTool(pi, {
		name: "delegate_to_outline",
		parameters: Type.Object({
			structure: Type.Optional(
				Type.String({
					description: "story_lines structure id to select (default: first in language).",
				}),
			),
			premise: Type.Optional(
				Type.String({
					description: "Premise text used to create story/premise.md when it is missing or empty.",
				}),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async run(ctx, rawParams, signal) {
			const params = rawParams as { structure?: string; premise?: string; language?: Language }
			const lang = resolveLanguage(ctx, { flag: params.language, cwd: ctx.cwd })
			const result = await runNovelOutline(ctx, {
				structure: params.structure,
				premise: params.premise,
				language: lang,
				signal,
			})
			return {
				content: [{ type: "text", text: formatOutlineSummary(result, lang) }],
				details: result,
			}
		},
	})
}

function formatOutlineSummary(result: OutlineRunResult, lang: Language): string {
	const lines = [
		result.structure
			? `- structure: ${result.structure.id} — ${result.structure.title} (${result.structure.language})`
			: "- structure: (none)",
		...result.artifacts.map((artifact) => `- ${artifact.outcome}: ${artifact.artifact}`),
		...result.warnings.map((warning) => `- warning: ${warning}`),
	]
	return formatRunSummary(
		lang,
		{
			en: `Outline run complete (language=${result.language}, status=${result.status}).`,
			zh: `大纲运行完成（语言：${result.language}，状态：${result.status}）。`,
		},
		lines,
	)
}
