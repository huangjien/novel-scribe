/** Language detection from prose (ADR-0007 §9): CJK-vs-letters ratio. */

import { countCjk, countLetters, DEFAULT_LANGUAGE, type Language } from "./language.ts"

/** Threshold above which prose is classified as Chinese. */
const CJK_THRESHOLD = 0.3

/**
 * Detect the working language of a text chunk. Returns `null` when too
 * short or too mixed to decide; caller falls through the override chain.
 */
export function detectLanguage(text: string): Language | null {
	const trimmed = text.trim()
	if (trimmed.length < 10) return null
	const cjk = countCjk(trimmed)
	const total = cjk + countLetters(trimmed)
	if (total === 0) return null
	const ratio = cjk / total
	if (ratio > CJK_THRESHOLD) return "zh"
	if (ratio > 0) return null // mixed — caller decides
	return DEFAULT_LANGUAGE
}
/** Sample a chapter body's first 2000 chars; null when empty/no signal. */
export function detectFromBody(body: string): Language | null {
	return body.trim().length === 0 ? null : detectLanguage(body.slice(0, 2000))
}
