import { isAbsolute, resolve } from "node:path"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { directorDispatch } from "../../packages/core/orchestrator/director.ts"
import { DEFAULT_LANGUAGE, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { loadRouteTable } from "./route.ts"

export function registerDirectorTool(pi: ExtensionAPI, routePath: string): void {
	const strings = toolStrings(DEFAULT_LANGUAGE, "run_director")
	pi.registerTool({
		name: "run_director",
		label: strings.label,
		description: strings.description,
		promptSnippet: strings.promptSnippet,
		promptGuidelines: [...strings.promptGuidelines],
		parameters: Type.Object({
			input: Type.String({ description: "Raw user input to route." }),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const p = params as { input: string; language?: "en" | "zh" }
			const path = isAbsolute(routePath) ? routePath : resolve(ctx.cwd, routePath)
			const table = loadRouteTable(path)
			const lang = resolveLanguage(ctx, { flag: p.language, cwd: ctx.cwd })
			const result = directorDispatch(p.input, table, lang)
			return {
				content: [{ type: "text", text: result.text }],
				details: result.details,
			}
		},
	})
}
