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
import { openWikiDb, resolveWikiDbPath } from "../wiki/db.ts"
import type { WikiCandidate, WikiPick, WikiResult } from "../wiki/schema.ts"

const MAX_CANDIDATES = 3
const MAX_SUMMARY_CHARS = 600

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

interface StoryLineRow {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

export function loadChoicesReferences(
	cwd: string,
	stage: ChoiceStage,
	lang: Language,
	filters: ChoiceFilters = {},
): WikiResult | null {
	if (stage === "tropes") {
		if (lang === "en") {
			return {
				query: "choices tropes: no writing_patterns source for en",
				candidates: [],
				picks: [],
				reranked: false,
			}
		}
		return loadTropeReferences(cwd, filters)
	}
	return loadPlotReferences(cwd, lang)
}

function loadTropeReferences(cwd: string, filters: ChoiceFilters): WikiResult | null {
	let rows: WritingPatternRow[]
	try {
		const db = openWikiDb(resolveWikiDbPath(cwd))
		const raw = db
			.prepare(
				"SELECT id, title, description, content, usage_rules, language FROM writing_patterns ORDER BY rowid",
			)
			.all() as Record<string, unknown>[]
		rows = raw.map((row) => ({
			id: typeof row.id === "string" ? row.id : "",
			title: typeof row.title === "string" ? row.title : "",
			description: typeof row.description === "string" ? row.description : "",
			content: typeof row.content === "string" ? row.content : "",
			usageRules: row.usage_rules,
		}))
	} catch {
		return null
	}

	const wantGenre = normalizeFilter(filters.genre)
	const wantTags = normalizeFilter(filters.tags)
	const matching = rows.filter((row) => matchesFilters(row.usageRules, wantGenre, wantTags))
	const capped = matching.slice(0, MAX_CANDIDATES)
	const candidates: WikiCandidate[] = capped.map((row) => ({
		table: "writing_patterns",
		id: row.id,
		title: row.title,
		summary: truncate(
			row.description.length > 0 ? row.description : row.content,
			MAX_SUMMARY_CHARS,
		),
		snippet: "",
		language: "",
		bm25: 0,
	}))
	const picks: WikiPick[] = capped.map((row) => ({
		table: "writing_patterns",
		id: row.id,
		rationale: "trope candidate",
	}))
	return {
		query: tropeQuery(wantGenre, wantTags),
		candidates,
		picks,
		reranked: false,
	}
}

function loadPlotReferences(cwd: string, lang: Language): WikiResult | null {
	let rows: StoryLineRow[]
	try {
		const db = openWikiDb(resolveWikiDbPath(cwd))
		const raw = db
			.prepare("SELECT id, title, content, language FROM story_lines ORDER BY rowid")
			.all() as Record<string, unknown>[]
		rows = raw.map((row) => ({
			id: typeof row.id === "string" ? row.id : "",
			title: typeof row.title === "string" ? row.title : "",
			content: typeof row.content === "string" ? row.content : "",
			language: typeof row.language === "string" ? row.language : "",
		}))
	} catch {
		return null
	}

	const filtered = filterPlotRows(rows, lang)
	const capped = filtered.slice(0, MAX_CANDIDATES)
	const candidates: WikiCandidate[] = capped.map((row) => ({
		table: "story_lines",
		id: row.id,
		title: row.title,
		summary: truncate(row.content, MAX_SUMMARY_CHARS),
		snippet: "",
		language: "",
		bm25: 0,
	}))
	const picks: WikiPick[] = capped.map((row) => ({
		table: "story_lines",
		id: row.id,
		rationale: "plot structure candidate",
	}))
	return {
		query: `choices plot: ${lang}`,
		candidates,
		picks,
		reranked: false,
	}
}

function filterPlotRows(rows: readonly StoryLineRow[], lang: Language): StoryLineRow[] {
	let filtered = rows.filter((row) => row.language === lang)
	if (filtered.length === 0 && lang === "zh") {
		filtered = rows.filter((row) => row.language === "en")
	}
	if (filtered.length === 0) return [...rows]
	return filtered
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
	const rowGenre = readUsageArray(usage, "genre")
	const rowTags = readUsageArray(usage, "tags")
	if (genre.length > 0 && !rowGenre.some((value) => genre.includes(value))) return false
	if (tags.length > 0 && !rowTags.some((value) => tags.includes(value))) return false
	return true
}

function parseUsageRules(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "string" || raw.trim().length === 0) return {}
	try {
		const parsed: unknown = JSON.parse(raw)
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
		return parsed as Record<string, unknown>
	} catch {
		return {}
	}
}

function readUsageArray(obj: Record<string, unknown>, key: "genre" | "tags"): string[] {
	const value = obj[key]
	if (!Array.isArray(value)) return []
	const out: string[] = []
	for (const item of value) {
		if (typeof item === "string" && item.trim().length > 0) out.push(item.trim())
	}
	return out
}

function normalizeFilter(values: readonly string[] | undefined): string[] {
	if (!values) return []
	const out: string[] = []
	for (const value of values) {
		if (typeof value === "string" && value.trim().length > 0) out.push(value.trim())
	}
	return out
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? text.slice(0, limit) : text
}
