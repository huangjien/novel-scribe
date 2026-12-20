/** Route table loader + matcher. Per ADR-0004 (Q13 + Q16). */

import { existsSync, readFileSync } from "node:fs"
import * as yaml from "js-yaml"

export interface RecursionCaps {
	readonly max_agent_depth: number
	readonly max_subagents_per_task: number
	readonly max_iterations: number
	readonly max_tokens_per_call: number
	readonly max_time_seconds: number
}
export interface RouteTrigger {
	readonly keywords: readonly string[]
	readonly phrases: readonly string[]
}
export type RouteAgents = { readonly primary: string; readonly support: readonly string[] }
export interface Route {
	readonly intent: string
	readonly description: string
	readonly triggers: RouteTrigger
	readonly agents: RouteAgents
	readonly requires_state: readonly string[]
	readonly transitions_status: readonly string[]
	readonly priority: number
}
export interface RouteTable {
	readonly version: number
	readonly routes: readonly Route[]
	readonly fallback: Route | null
	readonly recursion_caps_default: RecursionCaps
}
export interface MatchResult {
	readonly intent: string
	readonly route: Route
	readonly matched_via: "phrase" | "keyword"
	readonly matched_trigger: string
}
export interface FsAdapter {
	existsSync: (path: string) => boolean
	readFileSync: (path: string, encoding: "utf8") => string
}

const defaultFs: FsAdapter = { existsSync, readFileSync }

export function loadRouteTable(filePath: string, fsAdapter: FsAdapter = defaultFs): RouteTable {
	if (!fsAdapter.existsSync(filePath)) throw new Error(`route file not found: ${filePath}`)
	let parsed: unknown
	try {
		parsed = yaml.load(fsAdapter.readFileSync(filePath, "utf8"))
	} catch (err) {
		throw new Error(`route file YAML parse error: ${(err as Error).message}`)
	}
	return validateRouteTable(parsed, filePath)
}

export function matchRoute(input: string, table: RouteTable): MatchResult | null {
	const lower = input.toLowerCase().trim()
	if (lower.length === 0) return null
	const phrase: MatchResult[] = []
	const keyword: MatchResult[] = []
	for (const route of table.routes) {
		for (const p of route.triggers.phrases) {
			if (lower.includes(p.toLowerCase())) {
				phrase.push({ intent: route.intent, route, matched_via: "phrase", matched_trigger: p })
			}
		}
		for (const k of route.triggers.keywords) {
			if (lower.includes(k.toLowerCase())) {
				keyword.push({ intent: route.intent, route, matched_via: "keyword", matched_trigger: k })
			}
		}
	}
	const pool = phrase.length > 0 ? phrase : keyword
	if (pool.length === 0) return null
	// Highest priority wins; ties keep declared order (first wins).
	return pool.reduce((best, m) => (m.route.priority > best.route.priority ? m : best))
}

function requireObject(value: unknown, message: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null) throw new Error(message)
	return value as Record<string, unknown>
}
function validateRouteTable(value: unknown, source: string): RouteTable {
	const obj = requireObject(value, `route file ${source}: top-level must be an object`)
	const routesRaw = obj.routes
	if (!Array.isArray(routesRaw)) throw new Error(`route file ${source}: "routes" must be an array`)
	return {
		version: typeof obj.version === "number" ? obj.version : 1,
		routes: routesRaw.map((r, i) => validateRoute(r, `${source}::routes[${i}]`)),
		fallback: obj.fallback ? validateRoute(obj.fallback, `${source}::fallback`) : null,
		recursion_caps_default: validateRecursionCaps(
			obj.recursion_caps_default ?? {},
			`${source}::recursion_caps_default`,
		),
	}
}
function validateRoute(value: unknown, path: string): Route {
	const v = requireObject(value, `route ${path}: must be an object`)
	return {
		intent: stringField(v, "intent", path),
		description: stringField(v, "description", path),
		triggers:
			v.triggers === undefined
				? { keywords: [], phrases: [] }
				: validateTriggers(v.triggers, `${path}::triggers`),
		agents: validateAgents(v.agents, `${path}::agents`),
		requires_state: stringArrayField(v, "requires_state", path),
		transitions_status: stringArrayField(v, "transitions_status", path),
		priority: typeof v.priority === "number" ? v.priority : 50,
	}
}
function validateTriggers(value: unknown, path: string): RouteTrigger {
	const v = requireObject(value, `triggers ${path}: must be an object`)
	return {
		keywords: stringArrayField(v, "keywords", path),
		phrases: stringArrayField(v, "phrases", path),
	}
}
function validateAgents(value: unknown, path: string): RouteAgents {
	const v = requireObject(value, `agents ${path}: must be an object`)
	return {
		primary: stringField(v, "primary", path),
		support: stringArrayField(v, "support", path),
	}
}
function validateRecursionCaps(value: unknown, path: string): RecursionCaps {
	const v = requireObject(value, `recursion_caps ${path}: must be an object`)
	return {
		max_agent_depth: numberField(v, "max_agent_depth", path, 2),
		max_subagents_per_task: numberField(v, "max_subagents_per_task", path, 4),
		max_iterations: numberField(v, "max_iterations", path, 2),
		max_tokens_per_call: numberField(v, "max_tokens_per_call", path, 8000),
		max_time_seconds: numberField(v, "max_time_seconds", path, 120),
	}
}
function stringField(obj: Record<string, unknown>, key: string, path: string): string {
	const v = obj[key]
	if (typeof v !== "string") throw new Error(`${path}: "${key}" must be a string`)
	return v
}
function stringArrayField(obj: Record<string, unknown>, key: string, path: string): string[] {
	const v = obj[key]
	if (v === undefined) return []
	if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
		throw new Error(`${path}: "${key}" must be a string array`)
	}
	return v as string[]
}
function numberField(
	obj: Record<string, unknown>,
	key: string,
	path: string,
	defaultValue: number,
): number {
	const v = obj[key]
	if (v === undefined) return defaultValue
	if (typeof v !== "number") throw new Error(`${path}: "${key}" must be a number`)
	return v
}
