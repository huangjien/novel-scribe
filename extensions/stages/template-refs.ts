/**
 * Shared Q44 `template_refs` parser for upstream stages.
 *
 * Pure validation: entries must be objects with a known wiki table, a
 * non-empty id, a non-empty how_used, and must cite an id present in
 * the candidate set. Returns null on any violation so callers can
 * raise their localized error.
 */

import type { TemplateRef } from "../novel/schemas.ts"
import { WIKI_TABLES, type WikiTable } from "../wiki/schema.ts"

export function parseTemplateRefs(
	raw: unknown,
	allowed: ReadonlySet<string>,
): TemplateRef[] | null {
	if (!Array.isArray(raw) || raw.length === 0) return null
	const refs: TemplateRef[] = []
	for (const item of raw) {
		if (typeof item !== "object" || item === null || Array.isArray(item)) return null
		const entry = item as Record<string, unknown>
		const table = entry.table
		const id = entry.id
		const howUsed = entry.how_used
		if (
			typeof table !== "string" ||
			!(WIKI_TABLES as readonly string[]).includes(table) ||
			typeof id !== "string" ||
			id.trim().length === 0 ||
			typeof howUsed !== "string" ||
			howUsed.trim().length === 0 ||
			!allowed.has(`${table}\u0000${id}`)
		) {
			return null
		}
		refs.push({ table: table as WikiTable, id, how_used: howUsed })
	}
	return refs
}
