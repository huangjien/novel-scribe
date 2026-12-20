import type { TemplateRef } from "../novel/schemas.ts"
import { WIKI_TABLES, type WikiTable } from "./schema.ts"

type Plan = Record<string, unknown>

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

export function extractTemplateRefs(plan: Plan): readonly TemplateRef[] {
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
