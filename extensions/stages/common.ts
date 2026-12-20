import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import {
	completeStageYaml as completeStageYamlCore,
	type StageRequest,
} from "../../packages/core/stages/common.ts"
import type { StageRuntime } from "../../packages/core/stages/runtime.ts"
import { DEFAULT_LANGUAGE, type Language, localizedError, resolveLanguage } from "../i18n/index.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

export * from "../../packages/core/stages/common.ts"

type Model = NonNullable<ExtensionContext["model"]>
export type StageCtx = { novelRepo: string; lang: Language; model: Model }
export function resolveStageCtx(
	ctx: ExtensionContext,
	language: Language | undefined,
	toolName: string,
): StageCtx {
	const novelRepo = resolveNovelRepo(ctx.cwd).path
	const lang = language ?? resolveLanguage(ctx, { cwd: ctx.cwd })
	if (!ctx.model) localizedError(DEFAULT_LANGUAGE, "editor_no_model", toolName)
	return { novelRepo, lang, model: ctx.model }
}
async function piComplete(
	ctx: ExtensionContext,
	model: Model,
	systemPrompt: string,
	userMessage: string,
	signal?: AbortSignal,
): Promise<string> {
	const completion = await ctx.modelRegistry.complete(
		model,
		{ systemPrompt, messages: [{ role: "user", content: userMessage, timestamp: Date.now() }] },
		{ signal },
	)
	return completion.content
		.filter((b) => b.type === "text")
		.map((b) => ("text" in b ? b.text : ""))
		.join("")
}
export async function completeStageYaml(ctx: ExtensionContext, model: Model, req: StageRequest) {
	return completeStageYamlCore(
		(systemPrompt, userMessage, signal) =>
			piComplete(ctx, model, systemPrompt, userMessage, signal),
		req,
	)
}
export function piStageRuntime(
	ctx: ExtensionContext,
	language: Language | undefined,
	toolName: string,
): StageRuntime {
	const { lang, model } = resolveStageCtx(ctx, language, toolName)
	return {
		cwd: ctx.cwd,
		language: lang,
		complete: (systemPrompt, userMessage, signal) =>
			piComplete(ctx, model, systemPrompt, userMessage, signal),
	}
}
