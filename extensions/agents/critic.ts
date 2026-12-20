import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import {
	type CriticAgentDeps,
	type CriticIssue,
	type CriticPatternRef,
	type CriticReview,
	runCriticAgent,
} from "../../packages/core/agents/critic.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { injectWikiReferences } from "../wiki/context.ts"
import * as common from "./common.ts"

export type { CriticIssue, CriticPatternRef, CriticReview }

export function registerCriticAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_critic"),
		parameters: Type.Object({
			chapter_id: Type.String({ description: "Chapter filename or absolute path." }),
			rubric: Type.Optional(
				Type.String({ description: "Optional per-category severity thresholds." }),
			),
			language: common.languageParam(),
		}),
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = rawParams as { chapter_id: string; rubric?: string; language?: Language }
			const model = common.requireAgentModel(ctx, "delegate_to_critic")
			const lang = resolveLanguage(ctx, { flag: params.language, chapterPath: params.chapter_id })
			const deps: CriticAgentDeps = {
				cwd: ctx.cwd,
				complete: async (systemPrompt, userMessage, abortSignal) => {
					const result = await ctx.modelRegistry.complete(
						model,
						{
							systemPrompt,
							messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
						},
						abortSignal ? { signal: abortSignal } : {},
					)
					return common.extractTextFromResult(result)
				},
				injectWiki: (query, options) => injectWikiReferences(ctx, query, options),
				notify: (message, level) => ctx.ui.notify(message, level),
			}
			const result = await runCriticAgent(deps, {
				chapterId: params.chapter_id,
				...(params.rubric ? { rubric: params.rubric } : {}),
				language: lang,
				...(signal ? { signal } : {}),
			})
			return common.textResult(result.text, result.details)
		},
	})
}
