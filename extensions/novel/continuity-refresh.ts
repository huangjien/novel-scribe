/** Re-derive character beliefs from approved prose; optional language filter. */

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import type { Language } from "../i18n/index.ts"
import type { ChapterContent } from "./continuity.ts"
import { listApprovedChapters, parseScenesFromBody, readCharacterBeliefs } from "./continuity.ts"

export interface RefreshResult {
	readonly derivedCharacters: readonly string[]
	readonly preservedOverrides: readonly string[]
	readonly approvedChapterCount: number
	readonly outputPath: string
	readonly languageFilter: Language | null
	readonly chapterStats: {
		readonly matched: number
		readonly skipped: number
		readonly skippedChapters: readonly string[]
	}
	readonly languageBreakdown: Readonly<Record<Language, number>>
}

const BELIEFS_PATH = "state/character-beliefs.yaml"

export function refreshCharacterBeliefs(
	novelRepo: string,
	options: { readonly language?: Language } = {},
): RefreshResult {
	const allChapters = listApprovedChapters(novelRepo)
	const filter = options.language ?? null
	const matched: ChapterContent[] = []
	const skippedChapters: string[] = []
	const languageBreakdown: Record<Language, number> = { en: 0, zh: 0 }
	for (const ch of allChapters) {
		if (filter === null || ch.language === filter) matched.push(ch)
		else skippedChapters.push(ch.chapterPath)
	}
	languageBreakdown.en = allChapters.filter((ch) => ch.language === "en").length
	languageBreakdown.zh = allChapters.filter((ch) => ch.language === "zh").length
	const derived = new Map<string, Set<string>>()
	for (const chapter of matched) {
		for (const scene of parseScenesFromBody(chapter.body)) {
			const ids = derived.get(scene.pov) ?? new Set<string>()
			ids.add(scene.id)
			derived.set(scene.pov, ids)
		}
	}
	const existing = readCharacterBeliefs(novelRepo)
	const characters: Record<
		string,
		{ derived: { believes: string[] }; authored_overrides: string[] }
	> = {}
	const derivedCharacters = [...derived.keys()].sort()
	const preservedOverrides: string[] = []
	for (const character of derivedCharacters) {
		const believes = [...(derived.get(character) ?? [])].sort()
		const authored_overrides = [...(existing.characters[character]?.authored_overrides ?? [])]
		characters[character] = { derived: { believes }, authored_overrides }
		if (authored_overrides.length > 0) preservedOverrides.push(character)
	}
	const outPath = join(novelRepo, BELIEFS_PATH)
	mkdirSync(join(novelRepo, "state"), { recursive: true })
	writeFileSync(outPath, yaml.dump({ characters }, { lineWidth: 100 }), "utf8")
	return {
		derivedCharacters,
		preservedOverrides,
		approvedChapterCount: allChapters.length,
		outputPath: outPath,
		languageFilter: filter,
		chapterStats: { matched: matched.length, skipped: skippedChapters.length, skippedChapters },
		languageBreakdown,
	}
}
