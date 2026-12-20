/**
 * Outline pi tool wrapper. Per design §4.2 / ADR-0014.
 *
 * Registers `delegate_to_outline` so the Director can author the
 * paragraph outline + story lines. Errors propagate (tool convention).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { type OutlineRunResult, runNovelOutline } from "../stages/outline.ts"

export function registerOutlineTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "delegate_to_outline",
		label: toolStrings(DEFAULT_LANGUAGE, "delegate_to_outline").label,
		description: toolStrings(DEFAULT_LANGUAGE, "delegate_to_outline").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "delegate_to_outline").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "delegate_to_outline").promptGuidelines],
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
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const p = params as { structure?: string; premise?: string; language?: Language }
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = await runNovelOutline(ctx, {
				structure: p.structure,
				premise: p.premise,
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
	const structureLine = result.structure
		? `- structure: ${result.structure.id} — ${result.structure.title} (${result.structure.language})`
		: "- structure: (none)"
	const artifactLines = result.artifacts.map(
		(artifact) => `- ${artifact.outcome}: ${artifact.artifact}`,
	)
	const warningLines = result.warnings.map((warning) => `- warning: ${warning}`)
	if (lang === "zh") {
		const parts = [
			`大纲运行完成（语言：${result.language}，状态：${result.status}）。`,
			structureLine,
			...artifactLines,
			...warningLines,
		]
		return parts.join("\n")
	}
	return [
		`Outline run complete (language=${result.language}, status=${result.status}).`,
		structureLine,
		...artifactLines,
		...warningLines,
	].join("\n")
}
