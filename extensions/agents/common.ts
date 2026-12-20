/** Shared agent plumbing: model guard, LLM completion, text extraction. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, localizedError, toolStrings } from "../i18n/index.ts"
import { type AgentName, loadAgentPrompt } from "../i18n/prompts.ts"
export type AgentModel = NonNullable<ExtensionContext["model"]>
export function requireAgentModel(ctx: ExtensionContext, toolName: string): AgentModel {
	if (!ctx.model) localizedError(DEFAULT_LANGUAGE, "editor_no_model", toolName)
	return ctx.model
}
export function toolMeta(name: string) {
	const strings = toolStrings(DEFAULT_LANGUAGE, name)
	return { name, ...strings, promptGuidelines: [...strings.promptGuidelines] }
}
export function languageParam(description = "Override the working language for this call.") {
	return Type.Optional(Type.Union([Type.Literal("en"), Type.Literal("zh")], { description }))
}
export function textResult(text: string, details: Record<string, unknown>) {
	return { content: [{ type: "text" as const, text }], details }
}
export function extractTextFromResult(result: {
	content: Array<{ type: string; text?: string }>
}): string {
	return result.content
		.filter((b) => b.type === "text")
		.map((b) => b.text ?? "")
		.join("")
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
