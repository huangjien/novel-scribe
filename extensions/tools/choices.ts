/**
 * Choices pi tool wrapper. Per design §4.4 / ADR-0014.
 *
 * Registers `delegate_to_choices` so the Director can author trope and
 * plot-structure choices (`story/choices/tropes.yaml` +
 * `plot.yaml`). Errors propagate (tool convention).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { type ChoicesRunResult, runNovelChoices } from "../stages/choices.ts"
import type { ChoiceStage } from "../stages/choices-corpus.ts"

export function registerChoicesTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "delegate_to_choices",
		label: toolStrings(DEFAULT_LANGUAGE, "delegate_to_choices").label,
		description: toolStrings(DEFAULT_LANGUAGE, "delegate_to_choices").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "delegate_to_choices").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "delegate_to_choices").promptGuidelines],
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
				Type.Array(Type.String(), {
					description: "Tag filters for writing_patterns candidates.",
				}),
			),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const p = params as {
				stages?: readonly ChoiceStage[]
				genre?: readonly string[]
				tags?: readonly string[]
				language?: Language
			}
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = await runNovelChoices(ctx, {
				stages: p.stages,
				genre: p.genre,
				tags: p.tags,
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
	const artifactLines = result.artifacts.map(
		(artifact) => `- ${artifact.outcome}: ${artifact.artifact}`,
	)
	const warningLines = result.warnings.map((warning) => `- warning: ${warning}`)
	if (lang === "zh") {
		return [
			`选择运行完成（语言：${result.language}，状态：${result.status}）。`,
			...artifactLines,
			...warningLines,
		].join("\n")
	}
	return [
		`Choices run complete (language=${result.language}, status=${result.status}).`,
		...artifactLines,
		...warningLines,
	].join("\n")
}
