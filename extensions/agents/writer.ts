import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { runWriterAgent, type WriterAgentDeps } from "../../packages/core/agents/writer.ts"
import { isDraftable } from "../../packages/core/novel/context.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { injectWikiReferences } from "../wiki/context.ts"
import * as common from "./common.ts"

export { isDraftable }

export function registerWriterAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_writer"),
		parameters: Type.Object({
			chapter_id: Type.String({
				description:
					"Chapter filename (e.g. 0005.md) relative to novelRepo/chapters/, or an absolute path.",
			}),
			input: Type.Optional(
				Type.String({ description: "Optional user note (POV hint, scene focus, etc.)" }),
			),
			language: common.languageParam(
				"Override the working language for this call. Falls back to chapter frontmatter / settings / auto-detect.",
			),
		}),
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = rawParams as { chapter_id: string; input?: string; language?: Language }
			const model = common.requireAgentModel(ctx, "delegate_to_writer")
			const lang = resolveLanguage(ctx, { flag: params.language, chapterPath: params.chapter_id })
			const deps: WriterAgentDeps = {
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
			const result = await runWriterAgent(deps, {
				chapterId: params.chapter_id,
				...(params.input ? { input: params.input } : {}),
				language: lang,
				...(signal ? { signal } : {}),
			})
			return common.textResult(result.text, result.details)
		},
	})
}
