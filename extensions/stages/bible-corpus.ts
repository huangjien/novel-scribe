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

import { type DatabaseSyncInstance, openWikiDb, resolveWikiDbPath } from "../wiki/db.ts"
import type { WikiCandidate, WikiResult, WikiTable } from "../wiki/schema.ts"

const MAX_CANDIDATES = 5
const MAX_SUMMARY_CHARS = 600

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
		const db = openWikiDb(resolveWikiDbPath(cwd))
		const candidates =
			stage === "characters" ? readCharacterCandidates(db) : readSceneCandidates(db, stage)
		if (candidates.length === 0) return null
		const capped = candidates.slice(0, MAX_CANDIDATES)
		return {
			query: STAGE_QUERIES[stage],
			candidates: capped,
			picks: capped.map((c) => ({
				table: c.table,
				id: c.id,
				rationale: "corpus candidate",
			})),
			reranked: false,
		}
	} catch {
		return null
	}
}

function readSceneCandidates(
	db: DatabaseSyncInstance,
	stage: "world" | "politics",
): WikiCandidate[] {
	const rows = db
		.prepare("SELECT id, title, scene_summaries FROM scene_templates ORDER BY rowid")
		.all()
	const out: WikiCandidate[] = []
	for (const value of rows) {
		if (typeof value !== "object" || value === null) continue
		const row = value as Record<string, unknown>
		const title = asString(row.title)
		const physical = PHYSICAL_TITLES[title] === true
		if (stage === "world" ? !physical : physical) continue
		out.push(toCandidate("scene_templates", row.id, title, row.scene_summaries))
	}
	return out
}

function readCharacterCandidates(db: DatabaseSyncInstance): WikiCandidate[] {
	const rows = db
		.prepare("SELECT id, title, character_summaries FROM character_templates ORDER BY rowid")
		.all()
	const out: WikiCandidate[] = []
	for (const value of rows) {
		if (typeof value !== "object" || value === null) continue
		const row = value as Record<string, unknown>
		out.push(
			toCandidate("character_templates", row.id, asString(row.title), row.character_summaries),
		)
	}
	return out
}

function toCandidate(
	table: WikiTable,
	rawId: unknown,
	title: string,
	rawSummary: unknown,
): WikiCandidate {
	const summary = asString(rawSummary)
	return {
		table,
		id: asString(rawId),
		title,
		summary: summary.length > MAX_SUMMARY_CHARS ? summary.slice(0, MAX_SUMMARY_CHARS) : summary,
		snippet: "",
		language: "",
		bm25: 0,
	}
}

function asString(value: unknown): string {
	return typeof value === "string" ? value : ""
}
