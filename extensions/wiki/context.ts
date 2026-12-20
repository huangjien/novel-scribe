/** Wiki-first context injection (ADR-0008 Q21, Q22, Q23). */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import type { Language } from "../i18n/index.ts"
import { errorMessage } from "../i18n/index.ts"
import type { TemplateRef } from "../novel/schemas.ts"
import {
	createRerankBudget,
	dbMtimeMs,
	getCachedWikiResult,
	setCachedWikiResult,
	wikiCacheKey,
} from "./cache.ts"
import { resolveWikiDbPath } from "./db.ts"
import { searchWiki } from "./index.ts"
import { WIKI_TABLES, type WikiResult, type WikiTable } from "./schema.ts"

type Plan = Record<string, unknown>
const WRITER_TABLES: readonly WikiTable[] = ["scene_templates", "character_templates"]
const PLANNER_TABLES: readonly WikiTable[] = ["scene_templates", "story_lines"]
const CRITIC_TABLES: readonly WikiTable[] = ["writing_patterns", "scene_templates"]
const MAX_QUERY_LENGTH = 300

function squash(parts: readonly unknown[]): string {
	return parts
		.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
		.map((p) => p.trim())
		.join(" ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_QUERY_LENGTH)
}

export function writerWikiQuery({ plan, pov }: { plan: Plan; pov: string | null }): string {
	return squash([plan.objective, plan.conflict, plan.emotional_turn, pov && `POV ${pov}`])
}

export function plannerWikiQuery(input: {
	readonly activeStoryLines: readonly string[]
	readonly characterProfiles: Readonly<Record<string, string>>
	readonly existingPlan: Plan | null
}): string {
	const characters = Object.keys(input.characterProfiles).slice(0, 6).join(", ")
	return squash([
		input.existingPlan?.objective,
		input.activeStoryLines.join(", "),
		characters ? `characters: ${characters}` : "",
	])
}

export function criticWikiQuery({ plan, pov }: { plan: Plan | null; pov: string | null }): string {
	const refText = extractTemplateRefs(plan ?? {})
		.map((r) => `${r.table} ${r.id} ${r.how_used}`)
		.join("; ")
	return squash([refText, plan?.objective, plan?.conflict, pov && `POV ${pov}`])
}

function isWikiTable(value: unknown): value is WikiTable {
	return typeof value === "string" && (WIKI_TABLES as readonly string[]).includes(value)
}

function coerceTemplateRef(raw: unknown): TemplateRef | null {
	if (typeof raw !== "object" || raw === null) return null
	const r = raw as { table?: unknown; id?: unknown; how_used?: unknown }
	if (!isWikiTable(r.table)) return null
	if (typeof r.id !== "string" || r.id.trim().length === 0) return null
	if (typeof r.how_used !== "string" || r.how_used.trim().length === 0) return null
	return { table: r.table, id: r.id, how_used: r.how_used }
}

function extractTemplateRefs(plan: Plan): readonly TemplateRef[] {
	const scenes = Array.isArray(plan.scenes) ? plan.scenes : []
	const refSources = [
		plan.template_refs,
		...scenes.map((s) =>
			typeof s === "object" && s !== null ? (s as Plan).template_refs : undefined,
		),
	]
	return refSources
		.flatMap((source) => (Array.isArray(source) ? source : []))
		.map(coerceTemplateRef)
		.filter((ref): ref is TemplateRef => ref !== null)
}

export type TemplateRefCheck = { readonly valid: boolean; readonly reason: string }

export function validateTemplateRefs(plan: Plan): TemplateRefCheck {
	if (plan.template_refs_exempt === true) {
		const rationale = plan.template_refs_exempt_rationale
		if (typeof rationale === "string" && rationale.trim().length > 0) {
			return { valid: true, reason: "template_refs exempt with rationale" }
		}
		return {
			valid: false,
			reason: "template_refs_exempt is true but template_refs_exempt_rationale is missing or empty",
		}
	}
	const refs = extractTemplateRefs(plan)
	if (refs.length > 0) return { valid: true, reason: `${refs.length} template ref(s) cited` }
	return {
		valid: false,
		reason:
			"no template_refs cited and no template_refs_exempt: true — cite corpus templates or exempt explicitly (Q22 / ADR-0008)",
	}
}

export type WikiInjection = {
	readonly wikiReferences: WikiResult | null
	readonly wikiWarning: string | null
}

export interface InjectWikiOptions {
	readonly tables?: readonly WikiTable[]
	readonly topN?: number
	readonly language?: Language
	readonly rerank?: boolean
}

export async function injectWikiReferences(
	ctx: ExtensionContext,
	query: string,
	options: InjectWikiOptions = {},
): Promise<WikiInjection> {
	const lang = options.language ?? "en"
	const trimmed = query.trim()
	if (trimmed.length === 0) return { wikiReferences: null, wikiWarning: null }
	const degraded = (detail: string): WikiInjection => ({
		wikiReferences: null,
		wikiWarning: errorMessage(lang, "wiki_packet_degraded", detail),
	})
	const tables = options.tables ?? WRITER_TABLES
	const topN = options.topN ?? 5
	try {
		const dbPath = resolveWikiDbPath(ctx.cwd)
		const mtime = dbMtimeMs(dbPath)
		if (mtime === null) return degraded(`wiki DB not found: ${dbPath}`)
		const wantRerank = options.rerank ?? false
		const key = wikiCacheKey(trimmed, tables, topN, dbPath, wantRerank)
		const cached = getCachedWikiResult(key, mtime)
		if (cached) return { wikiReferences: cached, wikiWarning: null }
		let rerank = false
		let warning: string | null = null
		if (wantRerank) {
			rerank = createRerankBudget().tryConsume()
			if (!rerank) warning = errorMessage(lang, "wiki_rerank_budget")
		}
		const result = await searchWiki(ctx, trimmed, { tables, topN, rerank })
		setCachedWikiResult(key, mtime, result)
		return { wikiReferences: result, wikiWarning: warning }
	} catch (err) {
		return degraded((err as Error).message)
	}
}

export { CRITIC_TABLES, PLANNER_TABLES, WRITER_TABLES }
