/**
 * LLM Wiki — pi tool wrapper for `lookup_wst_prompt`. Per ADR-0014 §2 (Q40).
 *
 * Registers `lookup_wst_prompt` so agents and stages can read a prompt
 * from the wst `prompts` table at runtime with soft fallback (never
 * throws; misses return a structured `found: false` result).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, type Language, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { lookupWstPrompt } from "../wiki/index.ts"

export function registerLookupWstPromptTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "lookup_wst_prompt",
		label: toolStrings(DEFAULT_LANGUAGE, "lookup_wst_prompt").label,
		description: toolStrings(DEFAULT_LANGUAGE, "lookup_wst_prompt").description,
		promptSnippet: toolStrings(DEFAULT_LANGUAGE, "lookup_wst_prompt").promptSnippet,
		promptGuidelines: [...toolStrings(DEFAULT_LANGUAGE, "lookup_wst_prompt").promptGuidelines],
		parameters: Type.Object({
			prompt_key: Type.String({
				description: "The wst prompts table key to look up (e.g. system.snowflake_page).",
			}),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const p = params as { prompt_key: string; language?: Language }
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })

			const result = lookupWstPrompt(ctx.cwd, p.prompt_key, lang)

			const text = result.found
				? result.content
				: formatMiss(p.prompt_key, result.reason, result.available_keys, lang)

			return {
				content: [{ type: "text", text }],
				details: result,
			}
		},
	})
}

function formatMiss(
	promptKey: string,
	reason: "missing_key" | "db_unavailable",
	availableKeys: readonly string[],
	lang: Language,
): string {
	if (reason === "db_unavailable") {
		return lang === "zh"
			? "lookup_wst_prompt：维基数据库不可用（原因：db_unavailable）。"
			: "lookup_wst_prompt: wiki DB unavailable (reason: db_unavailable)."
	}
	if (lang === "zh") {
		const keys = availableKeys.length > 0 ? availableKeys.join(", ") : "（无）"
		return `lookup_wst_prompt：未找到提示词键「${promptKey}」（原因：missing_key）。\n可用键：${keys}`
	}
	const keys = availableKeys.length > 0 ? availableKeys.join(", ") : "(none)"
	return `lookup_wst_prompt: prompt key "${promptKey}" not found (reason: missing_key).\nAvailable keys: ${keys}`
}
