import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, localizedError } from "../i18n/index.ts"
import { type AgentName, loadAgentPrompt } from "../i18n/prompts.ts"

export {
	extractTextFromResult,
	formatRunSummary,
	textResult,
	toolMeta,
} from "../../packages/core/agents/common.ts"

import { extractTextFromResult } from "../../packages/core/agents/common.ts"

export type AgentModel = NonNullable<ExtensionContext["model"]>
export function requireAgentModel(ctx: ExtensionContext, toolName: string): AgentModel {
	if (!ctx.model) localizedError(DEFAULT_LANGUAGE, "editor_no_model", toolName)
	return ctx.model
}
export function languageParam(description = "Override the working language for this call.") {
	return Type.Optional(Type.Union([Type.Literal("en"), Type.Literal("zh")], { description }))
}
export async function completeAgentText(
	ctx: ExtensionContext,
	model: AgentModel,
	agent: AgentName,
	lang: Language,
	userMessage: string,
	signal?: AbortSignal,
): Promise<string> {
	const messages = [{ role: "user" as const, content: userMessage, timestamp: Date.now() }]
	const result = await ctx.modelRegistry.complete(
		model,
		{ systemPrompt: loadAgentPrompt(agent, lang), messages },
		signal ? { signal } : {},
	)
	return extractTextFromResult(result)
}
