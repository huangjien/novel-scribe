/** Language resolution chain (ADR-0007 §3): flag → frontmatter → settings → body → en. */

import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { detectFromBody } from "./detect.ts"
import { DEFAULT_LANGUAGE, isLanguage, type Language } from "./language.ts"

export interface ResolveLanguageOptions {
	readonly flag?: Language
	readonly chapterPath?: string
	readonly cwd?: string
}
/** Walk up to 5 ancestor dirs for `.pi/settings.json` / `settings.json`. */
export function readLanguageSetting(startDir: string): Language | null {
	let dir = resolve(startDir)
	for (let i = 0; i < 5; i++) {
		for (const path of [join(dir, ".pi", "settings.json"), join(dir, "settings.json")]) {
			if (!existsSync(path)) continue
			const lang = readLanguageFile(path)
			if (lang) return lang
		}
		const parent = dirname(dir)
		if (parent === dir) break
		dir = parent
	}
	return null
}
function readLanguageFile(path: string): Language | null {
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
		if (typeof parsed === "object" && parsed !== null && "language" in parsed) {
			return isLanguage(parsed.language) ? parsed.language : null
		}
	} catch {}
	return null
}
/** Minimal chapter-frontmatter parser — pure; no LLM, no DB. */
export interface ChapterFrontmatterLite {
	readonly language?: unknown
	readonly [key: string]: unknown
}
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?([\s\S]*)$/

export function readChapterFrontmatterLite(path: string): {
	frontmatter: ChapterFrontmatterLite
	body: string
} {
	try {
		const raw = readFileSync(path, "utf8")
		const m = FRONTMATTER_RE.exec(raw)
		if (!m) return { frontmatter: {}, body: raw }
		const [, yamlPart = "", body = ""] = m
		// Quote-stripping parser for frontmatter lines — avoids pulling js-yaml in.
		const frontmatter: Record<string, unknown> = {}
		for (const line of yamlPart.split(/\r?\n/)) {
			const colonAt = line.indexOf(":")
			if (colonAt === -1) continue
			const key = line.slice(0, colonAt).trim()
			if (!key) continue
			frontmatter[key] = line
				.slice(colonAt + 1)
				.trim()
				.replace(/^["']|["']$/g, "")
		}
		return { frontmatter, body }
	} catch {
		return { frontmatter: {}, body: "" }
	}
}
/** Resolve the working language for a session/tool call (pure file reads). */
export function resolveLanguage(
	ctx: ExtensionContext | { cwd: string },
	options: ResolveLanguageOptions = {},
): Language {
	if (options.flag) return options.flag
	const cwd = options.cwd ?? ctx.cwd
	const fm = options.chapterPath ? readChapterFrontmatterLite(options.chapterPath) : null
	if (fm && isLanguage(fm.frontmatter.language)) return fm.frontmatter.language
	const fromSettings = readLanguageSetting(cwd)
	if (fromSettings) return fromSettings
	if (fm) {
		const detected = detectFromBody(fm.body)
		if (detected) return detected
	}
	return DEFAULT_LANGUAGE
}
