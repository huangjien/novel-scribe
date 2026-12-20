import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import {
	extractYamlBlock,
	type PlannerAgentDeps,
	runPlannerAgent,
} from "../../packages/core/agents/planner.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { injectWikiReferences } from "../wiki/context.ts"
import * as common from "./common.ts"

export { extractYamlBlock }

const MAX_BATCH_CHAPTERS = 8
type PlannerParams = { chapter_id: string; chapters?: number; scope?: string; language?: Language }

export function registerPlannerAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_planner"),
		parameters: Type.Object({
			chapter_id: Type.String({ description: "Chapter filename (e.g. 0005.md) or absolute path." }),
			chapters: Type.Optional(
				Type.Number({
					minimum: 1,
					maximum: 8,
					description: `Plan this many successive chapters in one LLM call (ADR-0009). Default 1, max ${MAX_BATCH_CHAPTERS}.`,
				}),
			),
			scope: Type.Optional(Type.String({ description: "User note: POV hint, focus, etc." })),
			language: common.languageParam(),
		}),
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = rawParams as PlannerParams
			const model = common.requireAgentModel(ctx, "delegate_to_planner")
			const lang = resolveLanguage(ctx, { flag: params.language, chapterPath: params.chapter_id })
			const deps: PlannerAgentDeps = {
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
			const result = await runPlannerAgent(deps, {
				chapterId: params.chapter_id,
				...(params.chapters !== undefined ? { chapters: params.chapters } : {}),
				...(params.scope ? { scope: params.scope } : {}),
				language: lang,
				...(signal ? { signal } : {}),
			})
			return common.textResult(result.text, result.details)
		},
	})
}
