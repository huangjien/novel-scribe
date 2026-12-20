/**
 * Opt-in planner upstream gate. Per design P4 / §4.3 / ADR-0014.
 *
 * Active only when `story/beats/` exists. Then `delegate_to_planner`
 * requires a finalized beat sheet per target chapter (and, for batches,
 * a finalized `story/outline.md`). Repos without `story/beats/` keep
 * the pre-upstream behavior.
 */

import { existsSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { type Language, localizedError } from "../i18n/index.ts"

const CHAPTER_FILE_RE = /^(\d+)\.md$/

export function beatSheetPath(novelRepo: string, chapterNumber: number): string {
	return join(novelRepo, "story", "beats", `chapter-${String(chapterNumber).padStart(4, "0")}.md`)
}

export function extractChapterNumberFromPath(path: string): number | null {
	const match = CHAPTER_FILE_RE.exec(basename(path))
	if (!match?.[1]) return null
	const value = Number.parseInt(match[1], 10)
	return Number.isInteger(value) ? value : null
}

export function enforcePlannerUpstreamGate(input: {
	novelRepo: string
	chapterNumbers: readonly number[]
	requireOutline?: boolean
	lang: Language
}): void {
	const beatsDir = join(input.novelRepo, "story", "beats")
	if (!existsSync(beatsDir)) return

	const issues: string[] = []
	const outlinePath = join(input.novelRepo, "story", "outline.md")
	if (input.requireOutline) {
		if (!existsSync(outlinePath)) issues.push("story/outline.md missing")
		if (existsSync(`${outlinePath}.draft`)) issues.push("story/outline.md.draft pending")
	}
	for (const chapterNumber of input.chapterNumbers) {
		const beatPath = beatSheetPath(input.novelRepo, chapterNumber)
		const relative = `story/beats/chapter-${String(chapterNumber).padStart(4, "0")}.md`
		if (!existsSync(beatPath)) {
			issues.push(`${relative} missing`)
		}
		if (existsSync(`${beatPath}.draft`)) {
			issues.push(`${relative}.draft pending`)
		}
	}
	if (issues.length > 0) {
		localizedError(input.lang, "planner_upstream_gate", issues.join(", "))
	}
}

export function readBeatSheetExcerpt(
	novelRepo: string,
	chapterNumber: number,
	limit = 600,
): string | null {
	const beatsDir = join(novelRepo, "story", "beats")
	if (!existsSync(beatsDir)) return null
	const beatPath = beatSheetPath(novelRepo, chapterNumber)
	if (!existsSync(beatPath)) return null
	const text = readFileSync(beatPath, "utf8").trim()
	return text.length > limit ? text.slice(0, limit) : text
}
