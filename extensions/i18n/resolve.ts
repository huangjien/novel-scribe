import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { type ChapterFrontmatter, parseFrontmatter } from "../workflow/status.ts"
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
export function readChapterFrontmatterLite(path: string): {
	frontmatter: ChapterFrontmatter
	body: string
} {
	try {
		return parseFrontmatter(readFileSync(path, "utf8"))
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
