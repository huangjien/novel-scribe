import { injectWikiReferences } from "../../../extensions/wiki/context.ts"
import type { InjectWikiOptions, WikiInjection } from "../../core/wiki/context.ts"
import { createPiStageContext } from "./stage-context.ts"

export interface PiAgentDeps {
	readonly cwd: string
	readonly complete: (
		systemPrompt: string,
		userMessage: string,
		signal?: AbortSignal,
	) => Promise<string>
	readonly injectWiki: (query: string, options: InjectWikiOptions) => Promise<WikiInjection>
	readonly notify: (message: string, level?: "info" | "warning" | "error") => void
}

function extractText(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("")
}

export async function createPiAgentDeps(
	repo: string,
	configFlag: string | undefined,
	notify: (message: string, level?: "info" | "warning" | "error") => void,
): Promise<PiAgentDeps> {
	const ctx = await createPiStageContext(repo, configFlag)
	if (!ctx.model) throw new Error("producer model is not available")
	const model = ctx.model
	return {
		cwd: repo,
		complete: async (systemPrompt, userMessage, signal) => {
			const response = await ctx.modelRegistry.complete(
				model,
				{
					systemPrompt,
					messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
				},
				signal ? { signal } : {},
			)
			return extractText(response)
		},
		injectWiki: (query, options) => injectWikiReferences(ctx, query, options),
		notify,
	}
}
