/**
 * Deterministic beat-sheet corpus lookup over wst `story_lines` and
 * `scene_templates`. Per design §4.3 / ADR-0014.
 *
 * Never throws: missing/unreadable DB, empty tables, or query errors
 * return null so the stage can surface a localized error. The selected
 * story_lines structure plus up to 5 scene_templates become the sole
 * allowed `template_refs` set for the beats stage.
 */

import type { Language } from "../i18n/language.ts"
import { openWikiDb, resolveWikiDbPath } from "../wiki/db.ts"
import type { WikiCandidate, WikiPick, WikiResult } from "../wiki/schema.ts"

const MAX_STRUCTURE_CHARS = 1200
const MAX_SUMMARY_CHARS = 600
const MAX_SCENE_CANDIDATES = 5

export interface BeatsStructure {
	readonly id: string
	readonly title: string
	readonly content: string
}

export interface BeatsCorpusResult {
	readonly structure: BeatsStructure
	readonly references: WikiResult
}

interface StoryLineRow {
	readonly id: string
	readonly title: string
	readonly content: string
	readonly language: string
}

interface SceneRow {
	readonly id: string
	readonly title: string
	readonly summary: string
}

export function loadBeatsReferences(
	cwd: string,
	lang: Language,
	structureId?: string,
): BeatsCorpusResult | null {
	let storyRows: StoryLineRow[]
	let sceneRows: SceneRow[]
	try {
		const db = openWikiDb(resolveWikiDbPath(cwd))
		const rawStory = db
			.prepare("SELECT id, title, content, language FROM story_lines ORDER BY rowid")
			.all() as Record<string, unknown>[]
		storyRows = rawStory.map((row) => ({
			id: typeof row.id === "string" ? row.id : "",
			title: typeof row.title === "string" ? row.title : "",
			content: typeof row.content === "string" ? row.content : "",
			language: typeof row.language === "string" ? row.language : "",
		}))
		const rawScene = db
			.prepare("SELECT id, title, scene_summaries FROM scene_templates ORDER BY rowid")
			.all() as Record<string, unknown>[]
		sceneRows = rawScene.map((row) => ({
			id: typeof row.id === "string" ? row.id : "",
			title: typeof row.title === "string" ? row.title : "",
			summary: typeof row.scene_summaries === "string" ? row.scene_summaries : "",
		}))
	} catch {
		return null
	}

	if (storyRows.length === 0) return null
	const selected = selectStructureRow(storyRows, lang, structureId)
	if (!selected) return null
	return buildCorpusResult(selected, sceneRows)
}

function selectStructureRow(
	rows: readonly StoryLineRow[],
	lang: Language,
	structureId: string | undefined,
): StoryLineRow | null {
	if (structureId !== undefined && structureId.length > 0) {
		const found = rows.find((row) => row.id === structureId)
		if (found) return found
	}
	let filtered: readonly StoryLineRow[] = rows.filter((row) => row.language === lang)
	if (filtered.length === 0 && lang === "zh") {
		filtered = rows.filter((row) => row.language === "en")
	}
	if (filtered.length === 0) filtered = rows
	return filtered[0] ?? null
}

function buildCorpusResult(
	selected: StoryLineRow,
	sceneRows: readonly SceneRow[],
): BeatsCorpusResult {
	const structure: BeatsStructure = {
		id: selected.id,
		title: selected.title,
		content: truncate(selected.content, MAX_STRUCTURE_CHARS),
	}
	const candidates: WikiCandidate[] = [
		{
			table: "story_lines",
			id: selected.id,
			title: selected.title,
			summary: truncate(selected.content, MAX_SUMMARY_CHARS),
			snippet: "",
			language: "",
			bm25: 0,
		},
	]
	const picks: WikiPick[] = [
		{ table: "story_lines", id: selected.id, rationale: "selected structure" },
	]
	for (const scene of sceneRows.slice(0, MAX_SCENE_CANDIDATES)) {
		candidates.push({
			table: "scene_templates",
			id: scene.id,
			title: scene.title,
			summary: truncate(scene.summary, MAX_SUMMARY_CHARS),
			snippet: "",
			language: "",
			bm25: 0,
		})
		picks.push({ table: "scene_templates", id: scene.id, rationale: "scene skeleton" })
	}
	const references: WikiResult = {
		query: `beats corpus: ${selected.title}`,
		candidates,
		picks,
		reranked: false,
	}
	return { structure, references }
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? text.slice(0, limit) : text
}
