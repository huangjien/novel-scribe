/** Resolve novel-repo path (ADR-0001): settings.json → marker → cwd. */

import { existsSync, readFileSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent"

const NOVEL_STATE_MARKER = "novel-state.yaml"
const SETTINGS_FILE = "settings.json"

export interface ResolvedNovelRepo {
	readonly path: string
	readonly source: "settings" | "marker" | "fallback"
}
export function resolveNovelRepo(cwd: string): ResolvedNovelRepo {
	return (
		findNovelRepoInSettings(cwd) ?? findNovelRepoInMarker(cwd) ?? { path: cwd, source: "fallback" }
	)
}
function findNovelRepoInSettings(cwd: string): ResolvedNovelRepo | null {
	for (const dir of walkUp(cwd)) {
		const value = readNovelRepoField(join(dir, CONFIG_DIR_NAME, SETTINGS_FILE))
		if (value === null) continue
		return { path: isAbsolute(value) ? value : join(dir, value), source: "settings" }
	}
	return null
}
function readNovelRepoField(path: string): string | null {
	if (!existsSync(path)) return null
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
		if (typeof parsed !== "object" || parsed === null || !("novelRepo" in parsed)) return null
		const value = parsed.novelRepo
		return typeof value === "string" && value.length > 0 ? value : null
	} catch {
		return null
	}
}
function findNovelRepoInMarker(cwd: string): ResolvedNovelRepo | null {
	for (const dir of walkUp(cwd)) {
		if (existsSync(join(dir, CONFIG_DIR_NAME, NOVEL_STATE_MARKER))) {
			return { path: dir, source: "marker" }
		}
	}
	return null
}
/** Returns ancestor paths from `start` up to (and including) filesystem root. */
export function walkUp(start: string): string[] {
	const result: string[] = []
	let current = start
	while (true) {
		result.push(current)
		const parent = dirname(current)
		if (parent === current) break
		current = parent
	}
	return result
}
