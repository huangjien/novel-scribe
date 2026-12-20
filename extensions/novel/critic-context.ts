/** Critic scene-context composer: prose + plan + profiles + story lines. */

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { readStoryLines } from "./plan-context.ts"

export interface CriticContext {
	readonly novelRepo: string
	readonly chapterPath: string
	readonly chapterNumber: number | null
	readonly prose: string
	readonly wordCount: number
	readonly plan: Record<string, unknown> | null
	readonly pov: string | null
	readonly characterProfile: string | null
	readonly activeStoryLines: readonly string[]
	readonly storyLineIndex: readonly string[]
	readonly wikiReferences?: WikiResult | null
	readonly wikiWarning?: string | null
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?([\s\S]*)$/
const PO_MARKER = /@scene\b[\s\S]*?\bpov\s*[:=]\s*([-\w]+)/

export function composeCriticContext(options: {
	readonly chapterPath: string
	readonly cwd: string
}): CriticContext {
	const novelRepo = resolveNovelRepo(options.cwd).path
	const chapterPath = options.chapterPath.startsWith("/")
		? options.chapterPath
		: join(novelRepo, "chapters", options.chapterPath)
	if (!existsSync(chapterPath)) {
		throw new Error(`composeCriticContext: chapter file not found: ${chapterPath}`)
	}
	const raw = readFileSync(chapterPath, "utf8")
	const m = FRONTMATTER_RE.exec(raw)
	const prose = m?.[2] ?? raw
	let frontmatter: Record<string, unknown> = {}
	const header = m?.[1]
	if (header !== undefined && m?.[2] !== undefined) {
		try {
			frontmatter = yaml.load(header) as Record<string, unknown>
		} catch {
			// malformed frontmatter yields empty object
		}
	}
	const planRaw = frontmatter.plan
	const plan =
		typeof planRaw === "object" && planRaw !== null ? (planRaw as Record<string, unknown>) : null
	const pov = PO_MARKER.exec(prose)?.[1] || null
	const profilePath = pov ? join(novelRepo, "characters", pov, "profile.yaml") : null
	const characterProfile =
		profilePath && existsSync(profilePath) ? readFileSync(profilePath, "utf8") : null
	const trimmedProse = prose.trim()
	const { activeStoryLines, storyLineIndex } = readStoryLines(novelRepo)
	return {
		novelRepo,
		chapterPath,
		chapterNumber: typeof frontmatter.chapter === "number" ? (frontmatter.chapter as number) : null,
		prose,
		wordCount: trimmedProse.length === 0 ? 0 : trimmedProse.split(/\s+/).length,
		plan,
		pov,
		characterProfile,
		activeStoryLines,
		storyLineIndex,
	}
}
