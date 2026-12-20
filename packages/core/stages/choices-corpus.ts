/**
 * Deterministic choices corpus lookup over wst `writing_patterns`
 * (tropes) and `story_lines` (plot structures). Per design §4.4 /
 * ADR-0014.
 *
 * Never throws: missing/unreadable DB or query errors return null so
 * the stage can surface a localized error. An empty candidate list is
 * a legitimate result (e.g. tropes for English novels).
 */

import type { Language } from "../i18n/language.ts"
import type { WikiResult } from "../wiki/schema.ts"
import {
	filterByLanguage,
	readRows,
	readStoryLines,
	str,
	toCandidate,
	toPick,
	trimmedStrings,
	tryReadDb,
	wikiResult,
} from "./corpus-common.ts"

const MAX_CANDIDATES = 3

export type ChoiceStage = "tropes" | "plot"

export interface ChoiceFilters {
	readonly genre?: readonly string[]
	readonly tags?: readonly string[]
}

interface WritingPatternRow {
	readonly id: string
	readonly title: string
	readonly description: string
	readonly content: string
	readonly usageRules: unknown
}

export function loadChoicesReferences(
	cwd: string,
	stage: ChoiceStage,
	lang: Language,
	filters: ChoiceFilters = {},
): WikiResult | null {
	if (stage === "plot") return loadPlotReferences(cwd, lang)
	if (lang === "en") {
		return wikiResult("choices tropes: no writing_patterns source for en", [], [])
	}
	const rows = tryReadDb(cwd, (db) =>
		readRows(
			db,
			"SELECT id, title, description, content, usage_rules, language FROM writing_patterns ORDER BY rowid",
		).map((row) => ({
			id: str(row.id),
			title: str(row.title),
			description: str(row.description),
			content: str(row.content),
			usageRules: row.usage_rules,
		})),
	)
	if (!rows) return null
	const wantGenre = trimmedStrings(filters.genre ?? [])
	const wantTags = trimmedStrings(filters.tags ?? [])
	const capped: WritingPatternRow[] = rows
		.filter((row) => matchesFilters(row.usageRules, wantGenre, wantTags))
		.slice(0, MAX_CANDIDATES)
	const candidates = capped.map((row) =>
		toCandidate(
			"writing_patterns",
			row.id,
			row.title,
			row.description.length > 0 ? row.description : row.content,
		),
	)
	const picks = capped.map((row) => toPick("writing_patterns", row.id, "trope candidate"))
	return wikiResult(tropeQuery(wantGenre, wantTags), candidates, picks)
}

function loadPlotReferences(cwd: string, lang: Language): WikiResult | null {
	const rows = tryReadDb(cwd, (db) => readStoryLines(db))
	if (!rows) return null
	const capped = filterByLanguage(rows, lang).slice(0, MAX_CANDIDATES)
	const candidates = capped.map((row) => toCandidate("story_lines", row.id, row.title, row.content))
	const picks = capped.map((row) => toPick("story_lines", row.id, "plot structure candidate"))
	return wikiResult(`choices plot: ${lang}`, candidates, picks)
}

function tropeQuery(genre: readonly string[], tags: readonly string[]): string {
	const parts: string[] = []
	if (genre.length > 0) parts.push(`genre=${genre.join(",")}`)
	if (tags.length > 0) parts.push(`tags=${tags.join(",")}`)
	return `choices tropes: ${parts.length > 0 ? parts.join("; ") : "premise"}`
}

function matchesFilters(
	rawUsageRules: unknown,
	genre: readonly string[],
	tags: readonly string[],
): boolean {
	if (genre.length === 0 && tags.length === 0) return true
	const usage = parseUsageRules(rawUsageRules)
	const overlaps = (key: "genre" | "tags", want: readonly string[]) => {
		if (want.length === 0) return true
		const value = usage[key]
		if (!Array.isArray(value)) return false
		return trimmedStrings(value).some((rowValue) => want.includes(rowValue))
	}
	return overlaps("genre", genre) && overlaps("tags", tags)
}

function parseUsageRules(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "string" || raw.trim().length === 0) return {}
	try {
		const parsed: unknown = JSON.parse(raw)
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {}
	} catch {
		return {}
	}
}
