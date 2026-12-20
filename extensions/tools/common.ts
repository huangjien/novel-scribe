/**
 * Shared registration helper for upstream `delegate_to_*` tools.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import type { TObject } from "typebox"
import { DEFAULT_LANGUAGE, toolStrings } from "../i18n/index.ts"

export interface StageToolResult {
	content: Array<{ type: "text"; text: string }>
	details: unknown
}

export function registerStageTool(
	pi: ExtensionAPI,
	spec: {
		readonly name: string
		readonly parameters: TObject
		readonly run: (
			ctx: ExtensionContext,
			params: unknown,
			signal: AbortSignal | undefined,
		) => Promise<StageToolResult>
	},
): void {
	const strings = toolStrings(DEFAULT_LANGUAGE, spec.name)
	pi.registerTool({
		name: spec.name,
		label: strings.label,
		description: strings.description,
		promptSnippet: strings.promptSnippet,
		promptGuidelines: [...strings.promptGuidelines],
		parameters: spec.parameters,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			return spec.run(ctx, params, signal)
		},
	})
}

export function formatRunSummary(
	lang: string,
	header: { readonly en: string; readonly zh: string },
	lines: readonly string[],
): string {
	const title = lang === "zh" ? header.zh : header.en
	return [title, ...lines].join("\n")
}
