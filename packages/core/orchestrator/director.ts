import { localizedError } from "../i18n/index.ts"
import type { Language } from "../i18n/language.ts"
import { type MatchResult, matchRoute, type RouteTable } from "./route.ts"

export interface DirectorDispatchPlan {
	readonly intent: string
	readonly matched_via: string
	readonly matched_trigger: string
	readonly primary: string
	readonly support: readonly string[]
	readonly requires_state: readonly string[] | undefined
	readonly transitions_status: readonly string[] | undefined
}

export interface DirectorDispatchResult {
	readonly plan: DirectorDispatchPlan
	readonly text: string
	readonly details: Record<string, unknown>
}

export function dispatchPlan(match: MatchResult): DirectorDispatchPlan {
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

export function formatDirectorDispatch(plan: DirectorDispatchPlan, lang: Language): string {
	const zh = lang === "zh"
	const support = plan.support.join(zh ? "、" : ", ") || (zh ? "无" : "none")
	return zh
		? `调度器匹配：intent="${plan.intent}" via ${plan.matched_via}="${plan.matched_trigger}"。` +
				`主代理：${plan.primary}。支持：[${support}]。下一步：使用原始输入调用 delegate_to_${plan.primary}。`
		: `Director matched intent="${plan.intent}" via ${plan.matched_via}="${plan.matched_trigger}". ` +
				`Primary agent: ${plan.primary}. Support: [${support}]. ` +
				`Next: invoke delegate_to_${plan.primary} with the original input.`
}

export function directorDispatch(
	input: string,
	table: RouteTable,
	lang: Language,
): DirectorDispatchResult {
	const match = matchRoute(input, table)
	if (!match) localizedError(lang, "route_no_match", input)
	const plan = dispatchPlan(match)
	return {
		plan,
		text: formatDirectorDispatch(plan, lang),
		details: { ...plan, language: lang },
	}
}
