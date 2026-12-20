/** Rolling story recap (ADR-0014 Q45): `story/recap.md` authored state. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const RECAP_MAX_ENTRY_CHARS = 200
export const RECAP_MAX_CONTEXT_CHARS = 800

const SCENE_MARKER_RE = /@scene\b[^\n]*/g
const SENTENCE_TERMINATORS = [".", "!", "?", "。", "！", "？", "…"]
const RECAP_HEADER = "# Story Recap\n"

/** Cap normalized text at a sentence (≥40%) or word (≥60%) boundary, else hard cut. */
function capText(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text
	const window = text.slice(0, maxChars)
	const minSentence = Math.floor(maxChars * 0.4)
	let sentence = -1
	for (const term of SENTENCE_TERMINATORS) {
		const idx = window.lastIndexOf(term)
		if (idx >= minSentence) sentence = Math.max(sentence, idx)
	}
	if (sentence >= 0) {
		const cut = window.slice(0, sentence + 1).trim()
		if (cut.length > 0 && cut.length <= maxChars) return cut
	}
	const space = window.lastIndexOf(" ")
	const base = window.slice(0, space >= Math.floor(maxChars * 0.6) ? space : maxChars - 1)
	const trimmed = base.trimEnd()
	if (trimmed.length < maxChars) return `${trimmed}…`
	return `${trimmed.slice(0, Math.max(0, maxChars - 1))}…`
}

const normalizeAndCap = (text: string, maxChars: number): string => {
	const normalized = text.replace(/\s+/g, " ").trim()
	return normalized.length === 0 ? "" : capText(normalized, maxChars)
}

export const summarizeProseForRecap = (prose: string, maxChars = RECAP_MAX_ENTRY_CHARS): string =>
	normalizeAndCap(prose.replace(SCENE_MARKER_RE, " "), maxChars)

/** Append a recap entry to `<novelRepo>/story/recap.md`; null when empty. */
export function appendRecapEntry(
	novelRepo: string,
	chapterNumber: number | null,
	summary: string,
): string | null {
	const normalized = normalizeAndCap(summary, RECAP_MAX_ENTRY_CHARS)
	if (normalized.length === 0) return null
	const recapPath = join(novelRepo, "story", "recap.md")
	mkdirSync(join(novelRepo, "story"), { recursive: true })
	let content = existsSync(recapPath) ? readFileSync(recapPath, "utf8") : RECAP_HEADER
	if (content.length > 0 && !content.endsWith("\n")) content += "\n"
	content += `\n## Chapter ${chapterNumber ?? "?"}\n${normalized}\n`
	writeFileSync(recapPath, content, "utf8")
	return recapPath
}

/** Return the last `limit` characters of `story/recap.md`, or null if missing/blank. */
export function readRecapTail(novelRepo: string, limit = RECAP_MAX_CONTEXT_CHARS): string | null {
	const recapPath = join(novelRepo, "story", "recap.md")
	if (!existsSync(recapPath)) return null
	const trimmed = readFileSync(recapPath, "utf8").trim()
	if (trimmed.length === 0) return null
	if (limit <= 0) return ""
	return trimmed.length <= limit ? trimmed : trimmed.slice(trimmed.length - limit)
}
