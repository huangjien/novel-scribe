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
import type { WikiCandidate, WikiPick, WikiResult } from "../wiki/schema.ts"
import {
	filterByLanguage,
	readRows,
	readStoryLines,
	str,
	toCandidate,
	toPick,
	truncate,
	tryReadDb,
	wikiResult,
} from "./corpus-common.ts"

const MAX_STRUCTURE_CHARS = 1200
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
	const loaded = tryReadDb(cwd, (db) => {
		const storyRows = readStoryLines(db)
		const sceneRows: SceneRow[] = readRows(
			db,
			"SELECT id, title, scene_summaries FROM scene_templates ORDER BY rowid",
		).map((row) => ({
			id: str(row.id),
			title: str(row.title),
			summary: str(row.scene_summaries),
		}))
		return { storyRows, sceneRows }
	})
	if (!loaded || loaded.storyRows.length === 0) return null
	const explicit =
		structureId !== undefined && structureId.length > 0
			? loaded.storyRows.find((row) => row.id === structureId)
			: undefined
	const selected = explicit ?? filterByLanguage(loaded.storyRows, lang)[0]
	if (!selected) return null
	const structure: BeatsStructure = {
		id: selected.id,
		title: selected.title,
		content: truncate(selected.content, MAX_STRUCTURE_CHARS),
	}
	const candidates: WikiCandidate[] = [
		toCandidate("story_lines", selected.id, selected.title, selected.content),
	]
	const picks: WikiPick[] = [toPick("story_lines", selected.id, "selected structure")]
	for (const scene of loaded.sceneRows.slice(0, MAX_SCENE_CANDIDATES)) {
		candidates.push(toCandidate("scene_templates", scene.id, scene.title, scene.summary))
		picks.push(toPick("scene_templates", scene.id, "scene skeleton"))
	}
	return {
		structure,
		references: wikiResult(`beats corpus: ${selected.title}`, candidates, picks),
	}
}
