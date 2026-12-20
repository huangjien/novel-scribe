import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite"
import { fileURLToPath } from "node:url"
import type { WikiTable } from "./schema.ts"

const nodeRequire = createRequire(import.meta.url)
const sqliteModule = nodeRequire("node:sqlite") as typeof import("node:sqlite")
export const DatabaseSync = sqliteModule.DatabaseSync
export type { DatabaseSyncType }

/** In-repo snapshot of the wst reference corpus; wikiDbPath overrides it. */
export const DEFAULT_WIKI_DB_PATH = fileURLToPath(
	new URL("../../../data/scribe-2026-08-07-authorconsole-restore.db", import.meta.url),
)

export type DatabaseSyncInstance = DatabaseSyncType

export function readWikiDbPathSetting(novelRepoOrCwd: string): string | null {
	const candidates: string[] = []
	let dir = resolve(novelRepoOrCwd)
	for (let i = 0; i < 5; i++) {
		candidates.push(join(dir, ".pi", "settings.json"), join(dir, "settings.json"))
		const parent = dirname(dir)
		if (parent === dir) break
		dir = parent
	}
	for (const path of candidates) {
		if (!existsSync(path)) continue
		try {
			const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
			if (typeof parsed !== "object" || parsed === null || !("wikiDbPath" in parsed)) continue
			const wikiDbPath = parsed.wikiDbPath
			if (typeof wikiDbPath === "string" && wikiDbPath.length > 0) {
				return resolve(dirname(path), wikiDbPath)
			}
		} catch {}
	}
	return null
}

export const resolveWikiDbPath = (novelRepoOrCwd: string): string =>
	readWikiDbPathSetting(novelRepoOrCwd) ?? DEFAULT_WIKI_DB_PATH

let cachedDb: { path: string; db: DatabaseSyncInstance } | null = null

export function openWikiDb(path: string): DatabaseSyncInstance {
	const abs = resolve(path)
	if (cachedDb && cachedDb.path === abs) return cachedDb.db
	if (!existsSync(abs)) {
		throw new Error(
			`wiki DB not found at ${abs}. Set "wikiDbPath" in .pi/settings.json or restore ${DEFAULT_WIKI_DB_PATH}.`,
		)
	}
	const db = new DatabaseSync(abs, { readOnly: true, allowExtension: false })
	cachedDb = { path: abs, db }
	return db
}

export function _resetWikiDbCache(): void {
	if (!cachedDb) return
	try {
		cachedDb.db.close()
	} catch {}
	cachedDb = null
}

const FTS_COLUMNS: Record<WikiTable, readonly string[]> = {
	story_lines: ["title", "description", "content"],
	character_templates: ["title", "character_summaries", "character_synopses"],
	scene_templates: ["title", "scene_summaries", "scene_synopses"],
	writing_patterns: ["title", "description", "content"],
	prompts: ["prompt_key", "content"],
}

export const ftsColumnsFor = (table: WikiTable): readonly string[] => FTS_COLUMNS[table]
