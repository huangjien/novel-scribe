/** Director orchestrator (ADR-0004). Loads route.yaml at call time. */

import { isAbsolute, resolve } from "node:path"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { DEFAULT_LANGUAGE, localizedError, resolveLanguage, toolStrings } from "../i18n/index.ts"
import { loadRouteTable, type MatchResult, matchRoute } from "./route.ts"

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
			const match = matchRoute(p.input, table)
			if (!match) localizedError(lang, "route_no_match", p.input)
			const plan = dispatchPlan(match)
			const zh = lang === "zh"
			const support = plan.support.join(zh ? "、" : ", ") || (zh ? "无" : "none")
			const text = zh
				? `调度器匹配：intent="${plan.intent}" via ${plan.matched_via}="${plan.matched_trigger}"。` +
					`主代理：${plan.primary}。支持：[${support}]。下一步：使用原始输入调用 delegate_to_${plan.primary}。`
				: `Director matched intent="${plan.intent}" via ${plan.matched_via}="${plan.matched_trigger}". ` +
					`Primary agent: ${plan.primary}. Support: [${support}]. ` +
					`Next: invoke delegate_to_${plan.primary} with the original input.`
			return {
				content: [{ type: "text", text }],
				details: { ...plan, language: lang },
			}
		},
	})
}

function dispatchPlan(match: MatchResult) {
	return {
		intent: match.route.intent,
		matched_via: match.matched_via,
		matched_trigger: match.matched_trigger,
		primary: match.route.agents.primary,
		support: match.route.agents.support,
		requires_state: match.route.requires_state,
		transitions_status: match.route.transitions_status,
	}
}
