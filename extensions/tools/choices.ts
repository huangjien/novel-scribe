/**
 * Choices pi tool wrapper (`delegate_to_choices`). Per design §4.4 / ADR-0014.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type ChoicesRunResult, runNovelChoices } from "../stages/choices.ts"
import type { ChoiceStage } from "../stages/choices-corpus.ts"
import { formatRunSummary, registerStageTool } from "./common.ts"

export function registerChoicesTool(pi: ExtensionAPI): void {
	registerStageTool(pi, {
		name: "delegate_to_choices",
		parameters: Type.Object({
			stages: Type.Optional(
				Type.Array(Type.Union([Type.Literal("tropes"), Type.Literal("plot")]), {
					description: "Choice stages to run (default both: tropes then plot).",
				}),
			),
			genre: Type.Optional(
				Type.Array(Type.String(), {
					description: "Genre filters for writing_patterns candidates.",
				}),
			),
			tags: Type.Optional(
				Type.Array(Type.String(), { description: "Tag filters for writing_patterns candidates." }),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async run(ctx, rawParams, signal) {
			const params = rawParams as {
				stages?: readonly ChoiceStage[]
				genre?: readonly string[]
				tags?: readonly string[]
				language?: Language
			}
			const lang = resolveLanguage(ctx, { flag: params.language, cwd: ctx.cwd })
			const result = await runNovelChoices(ctx, {
				stages: params.stages,
				genre: params.genre,
				tags: params.tags,
				language: lang,
				signal,
			})
			return {
				content: [{ type: "text", text: formatChoicesSummary(result, lang) }],
				details: result,
			}
		},
	})
}

function formatChoicesSummary(result: ChoicesRunResult, lang: Language): string {
	return formatRunSummary(
		lang,
		{
			en: `Choices run complete (language=${result.language}, status=${result.status}).`,
			zh: `选择运行完成（语言：${result.language}，状态：${result.status}）。`,
		},
		[
			...result.artifacts.map((artifact) => `- ${artifact.outcome}: ${artifact.artifact}`),
			...result.warnings.map((warning) => `- warning: ${warning}`),
		],
	)
}
