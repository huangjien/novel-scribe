/**
 * Story-bible corpus selection. Per design §4.1 / ADR-0014.
 *
 * Deterministic reads from the wst snapshot: no LLM rerank, no FTS.
 * `scene_templates` rows are split by physical title (world) vs the
 * remaining rows (politics); `character_templates` feeds characters.
 * `language_code` is unreliable in the corpus and is never a filter.
 *
 * Never throws: missing/unreadable DB or an empty candidate set returns
 * `null` so the stage can surface a localized error.
 */

import type { DatabaseSyncInstance } from "../wiki/db.ts"
import type { WikiCandidate, WikiResult } from "../wiki/schema.ts"
import { openCorpusDb, readRows, str, toCandidate, toPick, wikiResult } from "./corpus-common.ts"

const MAX_CANDIDATES = 5

/** Physical-environment scene titles in the snapshot (exact titles). */
const PHYSICAL_TITLES: Readonly<Record<string, true>> = {
	南极: true,
	冥王星的日出: true,
	侏罗纪的丛林: true,
	三叠纪的地球: true,
	寒武纪的地球: true,
	马里亚纳海沟底部: true,
	珠穆朗玛峰峰顶: true,
	泰坦尼克号: true,
	丧尸围城: true,
}

const STAGE_QUERIES: Readonly<Record<"world" | "politics" | "characters", string>> = {
	world: "story bible: physical world, geography, era, sensory register",
	politics: "story bible: polity, power structure, stability and collapse",
	characters: "story bible: character archetypes, drives, psychology, arcs",
}

export function loadBibleReferences(
	cwd: string,
	stage: "world" | "politics" | "characters",
): WikiResult | null {
	try {
		const db = openCorpusDb(cwd)
		const candidates =
			stage === "characters" ? readCharacterCandidates(db) : readSceneCandidates(db, stage)
		if (candidates.length === 0) return null
		const capped = candidates.slice(0, MAX_CANDIDATES)
		return wikiResult(
			STAGE_QUERIES[stage],
			capped,
			capped.map((c) => toPick(c.table, c.id, "corpus candidate")),
		)
	} catch {
		return null
	}
}

function readSceneCandidates(
	db: DatabaseSyncInstance,
	stage: "world" | "politics",
): WikiCandidate[] {
	return readRows(
		db,
		"SELECT id, title, scene_summaries FROM scene_templates ORDER BY rowid",
	).flatMap((row) => {
		const title = str(row.title)
		const physical = PHYSICAL_TITLES[title] === true
		if (stage === "world" ? !physical : physical) return []
		return [toCandidate("scene_templates", str(row.id), title, str(row.scene_summaries))]
	})
}

function readCharacterCandidates(db: DatabaseSyncInstance): WikiCandidate[] {
	return readRows(
		db,
		"SELECT id, title, character_summaries FROM character_templates ORDER BY rowid",
	).map((row) =>
		toCandidate("character_templates", str(row.id), str(row.title), str(row.character_summaries)),
	)
}
