/**
 * Rolling story recap (ADR-0014 Q45 / design §7).
 *
 * `story/recap.md` is authored state, not canon. The Writer appends one
 * short entry (≤200 chars) after merging each chapter's prose; the author
 * can edit the file freely and no approval gate is attached. Context
 * assembly reads the recap tail (≤800 chars) so chapter N sees summaries
 * of chapters 1..N-1 instead of their full prose.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const RECAP_MAX_ENTRY_CHARS = 200
export const RECAP_MAX_CONTEXT_CHARS = 800

const SCENE_MARKER_RE = /@scene\b[^\n]*/g
const SENTENCE_TERMINATORS = [".", "!", "?", "。", "！", "？", "…"]
const RECAP_HEADER = "# Story Recap\n"

function lastTerminatorIndex(window: string, minIndex: number): number {
	let best = -1
	for (const term of SENTENCE_TERMINATORS) {
		let idx = window.lastIndexOf(term)
		while (idx >= 0) {
			if (idx >= minIndex) {
				best = Math.max(best, idx)
				break
			}
			idx = window.lastIndexOf(term, idx - 1)
		}
	}
	return best
}

/**
 * Cap already-normalized text to `maxChars`, preferring a sentence
 * boundary at/after 40%, then a word boundary at/after 60%, otherwise a
 * hard cut; ellipsis is appended on word/hard cuts and the final length
 * never exceeds `maxChars`.
 */
function capText(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text
	const window = text.slice(0, maxChars)
	const sentence = lastTerminatorIndex(window, Math.floor(maxChars * 0.4))
	if (sentence >= 0) {
		const cut = window.slice(0, sentence + 1).trim()
		if (cut.length > 0 && cut.length <= maxChars) return cut
	}
	const space = window.lastIndexOf(" ")
	let base: string
	if (space >= Math.floor(maxChars * 0.6)) {
		base = window.slice(0, space)
	} else {
		base = window.slice(0, maxChars - 1)
	}
	const trimmed = base.trimEnd()
	const withEllipsis = `${trimmed}…`
	if (withEllipsis.length <= maxChars) return withEllipsis
	return `${trimmed.slice(0, Math.max(0, maxChars - 1))}…`
}

/**
 * Strip `@scene` markers, collapse whitespace, and cap to `maxChars`
 * at a sentence or word boundary. Deterministic and CJK safe.
 */
export function summarizeProseForRecap(prose: string, maxChars = RECAP_MAX_ENTRY_CHARS): string {
	const stripped = prose.replace(SCENE_MARKER_RE, " ")
	const normalized = stripped.replace(/\s+/g, " ").trim()
	if (normalized.length === 0) return ""
	return capText(normalized, maxChars)
}

function normalizeRecapEntry(summary: string, maxChars = RECAP_MAX_ENTRY_CHARS): string {
	const normalized = summary.replace(/\s+/g, " ").trim()
	if (normalized.length === 0) return ""
	return capText(normalized, maxChars)
}

/**
 * Append a recap entry to `<novelRepo>/story/recap.md`. Preserves any
 * existing content byte-for-byte and never touches canon. Returns the
 * recap file path, or null when the summary is empty.
 */
export function appendRecapEntry(
	novelRepo: string,
	chapterNumber: number | null,
	summary: string,
): string | null {
	const normalized = normalizeRecapEntry(summary)
	if (normalized.length === 0) return null
	const storyDir = join(novelRepo, "story")
	mkdirSync(storyDir, { recursive: true })
	const recapPath = join(storyDir, "recap.md")
	let content = existsSync(recapPath) ? readFileSync(recapPath, "utf8") : RECAP_HEADER
	if (content.length > 0 && !content.endsWith("\n")) content += "\n"
	content += `\n## Chapter ${chapterNumber ?? "?"}\n${normalized}\n`
	writeFileSync(recapPath, content, "utf8")
	return recapPath
}

/**
 * Return the last `limit` characters of `story/recap.md`, or null when
 * the file is missing or blank.
 */
export function readRecapTail(novelRepo: string, limit = RECAP_MAX_CONTEXT_CHARS): string | null {
	const recapPath = join(novelRepo, "story", "recap.md")
	if (!existsSync(recapPath)) return null
	const trimmed = readFileSync(recapPath, "utf8").trim()
	if (trimmed.length === 0) return null
	if (limit <= 0) return ""
	if (trimmed.length <= limit) return trimmed
	return trimmed.slice(trimmed.length - limit)
}
