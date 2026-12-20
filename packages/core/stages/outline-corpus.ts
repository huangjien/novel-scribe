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
import type { WikiResult } from "../wiki/schema.ts"
import {
	filterByLanguage,
	openCorpusDb,
	readStoryLines,
	type StoryLineRow,
	toCandidate,
	toPick,
	truncate,
	wikiResult,
} from "./corpus-common.ts"

const MAX_STRUCTURE_CHARS = 1200

export interface OutlineStructure {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

export type OutlineStructureLookup =
	| { found: true; structure: OutlineStructure; references: WikiResult }
	| { found: false; reason: "db_unavailable" | "missing_structure" | "no_rows"; detail: string }

export function loadOutlineStructure(
	cwd: string,
	lang: Language,
	structureId?: string,
): OutlineStructureLookup {
	let rows: StoryLineRow[]
	try {
		rows = readStoryLines(openCorpusDb(cwd))
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err)
		return { found: false, reason: "db_unavailable", detail }
	}
	if (rows.length === 0) {
		return { found: false, reason: "no_rows", detail: "story_lines table has no rows" }
	}
	if (structureId !== undefined && structureId.length > 0) {
		const selected = rows.find((row) => row.id === structureId)
		if (!selected) {
			const available = rows.map((row) => row.id).join(", ")
			return {
				found: false,
				reason: "missing_structure",
				detail: `structure id "${structureId}" not found; available: ${available}`,
			}
		}
		return buildLookup(selected)
	}
	const selected = filterByLanguage(rows, lang)[0]
	if (!selected) {
		return {
			found: false,
			reason: "no_rows",
			detail: "story_lines table has no selectable row",
		}
	}
	return buildLookup(selected)
}

function buildLookup(selected: StoryLineRow): OutlineStructureLookup {
	const structure: OutlineStructure = {
		id: selected.id,
		title: selected.title,
		content: truncate(selected.content, MAX_STRUCTURE_CHARS),
		language: selected.language,
	}
	const candidate = toCandidate(
		"story_lines",
		selected.id,
		selected.title,
		selected.content,
		selected.language,
	)
	const references = wikiResult(
		`story_lines structure: ${selected.title}`,
		[candidate],
		[toPick("story_lines", selected.id, "selected structure")],
	)
	return { found: true, structure, references }
}
