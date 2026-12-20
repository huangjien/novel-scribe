/**
 * Deterministic outline structure lookup over wst `story_lines`. Per
 * design §4.2 / ADR-0014.
 *
 * Never throws: missing/unreadable DB or empty table returns a
 * structured miss so the stage can surface a localized error. The
 * selected structure becomes the sole allowed `template_refs` set for
 * the outline stage.
 */

import type { Language } from "../i18n/language.ts"
import { openWikiDb, resolveWikiDbPath } from "../wiki/db.ts"
import type { WikiResult } from "../wiki/schema.ts"

const MAX_STRUCTURE_CHARS = 1200
const MAX_SUMMARY_CHARS = 600

export interface OutlineStructure {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

export type OutlineStructureLookup =
	| { found: true; structure: OutlineStructure; references: WikiResult }
	| { found: false; reason: "db_unavailable" | "missing_structure" | "no_rows"; detail: string }

interface StructureRow {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

export function loadOutlineStructure(
	cwd: string,
	lang: Language,
	structureId?: string,
): OutlineStructureLookup {
	let rows: StructureRow[]
	try {
		rows = readStructureRows(cwd)
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err)
		return { found: false, reason: "db_unavailable", detail }
	}

	if (rows.length === 0) {
		return { found: false, reason: "no_rows", detail: "story_lines table has no rows" }
	}

	const selection = selectStructureRow(rows, lang, structureId)
	if (selection.kind === "miss") return selection.miss
	return buildLookup(selection.row)
}

type RowSelection =
	| { kind: "row"; row: StructureRow }
	| { kind: "miss"; miss: OutlineStructureLookup }

function readStructureRows(cwd: string): StructureRow[] {
	const db = openWikiDb(resolveWikiDbPath(cwd))
	const raw = db
		.prepare("SELECT id, title, content, language FROM story_lines ORDER BY rowid")
		.all() as Record<string, unknown>[]
	return raw.map((row) => ({
		id: typeof row.id === "string" ? row.id : "",
		title: typeof row.title === "string" ? row.title : "",
		content: typeof row.content === "string" ? row.content : "",
		language: typeof row.language === "string" ? row.language : "",
	}))
}

function selectStructureRow(
	rows: readonly StructureRow[],
	lang: Language,
	structureId: string | undefined,
): RowSelection {
	if (structureId !== undefined && structureId.length > 0) {
		const selected = rows.find((row) => row.id === structureId)
		if (!selected) {
			const available = rows.map((row) => row.id).join(", ")
			return {
				kind: "miss",
				miss: {
					found: false,
					reason: "missing_structure",
					detail: `structure id "${structureId}" not found; available: ${available}`,
				},
			}
		}
		return { kind: "row", row: selected }
	}
	let filtered: readonly StructureRow[] = rows.filter((row) => row.language === lang)
	if (filtered.length === 0 && lang === "zh") {
		filtered = rows.filter((row) => row.language === "en")
	}
	if (filtered.length === 0) filtered = rows
	const first = filtered[0]
	if (!first) {
		return {
			kind: "miss",
			miss: {
				found: false,
				reason: "no_rows",
				detail: "story_lines table has no selectable row",
			},
		}
	}
	return { kind: "row", row: first }
}

function buildLookup(selected: StructureRow): OutlineStructureLookup {
	const content =
		selected.content.length > MAX_STRUCTURE_CHARS
			? selected.content.slice(0, MAX_STRUCTURE_CHARS)
			: selected.content
	const structure: OutlineStructure = {
		id: selected.id,
		title: selected.title,
		content,
		language: selected.language,
	}
	const summary =
		selected.content.length > MAX_SUMMARY_CHARS
			? selected.content.slice(0, MAX_SUMMARY_CHARS)
			: selected.content
	const references: WikiResult = {
		query: `story_lines structure: ${selected.title}`,
		candidates: [
			{
				table: "story_lines",
				id: selected.id,
				title: selected.title,
				summary,
				snippet: "",
				language: selected.language,
				bm25: 0,
			},
		],
		picks: [{ table: "story_lines", id: selected.id, rationale: "selected structure" }],
		reranked: false,
	}
	return { found: true, structure, references }
}
