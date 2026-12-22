/**
 * Sync the cloud corpus mirror (data-api `GET corpus/export`) into a
 * local wiki-ready SQLite database.
 *
 * Phase 1 of the corpus-cloud integration (see docs/corpus-cloud-sync.md):
 * the cloud is the source of truth for corpus rows; this script pulls a
 * read-only snapshot of them and rebuilds a local mirror that the
 * existing wiki stack (packages/core/wiki) can consume unchanged —
 * same table names, same FTS5 external-content triggers, because the
 * mirror starts as a copy of the in-repo wiki snapshot and only the
 * rows are replaced.
 *
 * Read-only guarantee: the script issues exactly one HTTP call, a GET.
 * It never sends credentials anywhere but the Authorization header, and
 * a read-scope token cannot write on the server side.
 *
 * Usage:
 *   npm run corpus:sync
 *
 * Environment:
 *   CORPUS_API_URL  data API root, default https://data.huangjien.com/api/v1/
 *   CORPUS_TOKEN    "id.secret" bearer token with read scope (required)
 *   CORPUS_DB       mirror output path, default data/corpus-cloud.db
 *   WIKI_SNAPSHOT   schema template, default data/scribe-2026-08-07-authorconsole-restore.db
 */
import { copyFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"

/** The bind values node:sqlite accepts. */
type SqlValue = string | number | bigint | Uint8Array | null

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..")
const apiUrl = (process.env["CORPUS_API_URL"] ?? "https://data.huangjien.com/api/v1/").replace(
	/\/?$/,
	"/",
)
const token = (process.env["CORPUS_TOKEN"] ?? "").trim()
const mirrorPath = process.env["CORPUS_DB"] ?? join(repoRoot, "data", "corpus-cloud.db")
const snapshotPath =
	process.env["WIKI_SNAPSHOT"] ??
	join(repoRoot, "data", "scribe-2026-08-07-authorconsole-restore.db")

if (token === "") {
	console.error("corpus sync: CORPUS_TOKEN is not set (needs a read-scope token)")
	process.exit(1)
}

/** The tables the wiki stack reads, in sync order. */
const TABLES = [
	"story_lines",
	"character_templates",
	"scene_templates",
	"writing_patterns",
	"prompts",
] as const

interface ExportLine {
	table: string
	row: Record<string, unknown>
}

async function fetchExport(): Promise<string> {
	const res = await fetch(new URL("corpus/export", apiUrl), {
		headers: { Authorization: `Bearer ${token}` },
		redirect: "error",
		signal: AbortSignal.timeout(60_000),
	})
	if (!res.ok) {
		throw new Error(`GET corpus/export: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
	}
	return res.text()
}

// The snapshot donates its schema: table DDL, FTS5 external-content
// tables, sync triggers — everything the wiki reader assumes. Rows are
// replaced wholesale below.
mkdirSync(dirname(mirrorPath), { recursive: true })
copyFileSync(snapshotPath, mirrorPath)
const db = new DatabaseSync(mirrorPath)
for (const table of TABLES) {
	db.exec(`DELETE FROM ${table}`)
}

const raw = await fetchExport()
const rows: ExportLine[] = []
for (const line of raw.split("\n")) {
	if (line.trim() === "") continue
	rows.push(JSON.parse(line) as ExportLine)
}

const counts: Record<string, number> = {}
for (const { table, row } of rows) {
	if (!TABLES.includes(table as (typeof TABLES)[number])) continue
	const columns = Object.keys(row)
	// The snapshot schema wants created_at NOT NULL on the two template
	// tables, but the cloud corpus registry carries only updated_at for
	// them — fall back to it (then to now) so the mirror stays valid.
	const values: SqlValue[] = columns.map((column): SqlValue => (row[column] as SqlValue) ?? null)
	if (table === "character_templates" || table === "scene_templates") {
		if (!columns.includes("created_at")) {
			columns.push("created_at")
			values.push((row["updated_at"] as SqlValue) ?? new Date().toISOString())
		}
	}
	const placeholders = columns.map(() => "?").join(", ")
	db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`).run(...values)
	counts[table] = (counts[table] ?? 0) + 1
}

db.exec(
	`CREATE TABLE IF NOT EXISTS corpus_sync_log (
		synced_at TEXT NOT NULL,
		rows INTEGER NOT NULL,
		source TEXT NOT NULL
	)`,
)
db.prepare(`INSERT INTO corpus_sync_log (synced_at, rows, source) VALUES (?, ?, ?)`).run(
	new Date().toISOString(),
	rows.length,
	apiUrl,
)
// External-content FTS5 indexes are not populated by plain INSERTs (the
// snapshot carries no sync triggers) — rebuild each index from its
// content table, the FTS5-documented bulk-load path.
for (const table of TABLES) {
	db.exec(`INSERT INTO ${table}_fts(${table}_fts) VALUES('rebuild')`)
}
db.close()

const summary = Object.entries(counts)
	.map(([table, n]) => `${table}: ${n}`)
	.join(", ")
console.log(`corpus sync: ${mirrorPath} — ${rows.length} rows (${summary})`)
