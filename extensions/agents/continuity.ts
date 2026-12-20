import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { type ContinuityMode, runContinuityAgent } from "../../packages/core/agents/continuity.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { languageParam, textResult, toolMeta } from "./common.ts"

interface ContinuityParams {
	query: string
	mode?: ContinuityMode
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
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = await runContinuityAgent(
				{
					cwd: ctx.cwd,
					notify: (message, level) => ctx.ui.notify(message, level),
				},
				{
					query: p.query,
					...(p.mode ? { mode: p.mode } : {}),
					...(p.character ? { character: p.character } : {}),
					...(p.chapter_index !== undefined ? { chapterIndex: p.chapter_index } : {}),
					language: lang,
				},
			)
			return textResult(result.text, result.details)
		},
	})
}
