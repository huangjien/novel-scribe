/** Scene context packet composer (Q7): deterministic, programmatic reads. */

import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import * as yaml from "js-yaml"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { readRecapTail } from "./recap.ts"

export interface SceneContext {
	readonly novelRepo: string
	readonly chapterPath: string
	readonly chapterNumber: number | null
	readonly status: string | null
	readonly plan: Record<string, unknown>
	readonly pov: string | null
	readonly characterProfile: string | null
	readonly wordCountBefore: number
	readonly recapTail: string | null
	readonly wikiReferences?: WikiResult | null
	readonly wikiWarning?: string | null
}
export interface FsAdapter {
	existsSync: (path: string) => boolean
	readFileSync: (path: string, encoding: "utf8") => string
}

const defaultFs: FsAdapter = { existsSync, readFileSync }
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?([\s\S]*)$/
const PLAN_EXCLUDED = ["status", "title", "chapter", "pov"]

export function composeSceneContext(options: {
	readonly chapterPath: string
	readonly novelRepo?: string
	readonly cwd: string
	readonly fsAdapter?: FsAdapter
}): SceneContext {
	const fs = options.fsAdapter ?? defaultFs
	const novelRepo = options.novelRepo ?? resolveNovelRepo(options.cwd).path
	const chapterPath = isAbsolute(options.chapterPath)
		? options.chapterPath
		: join(novelRepo, "chapters", options.chapterPath)
	if (!fs.existsSync(chapterPath)) {
		throw new Error(`composeSceneContext: chapter file not found: ${chapterPath}`)
	}
	const [frontmatter, body] = parseYamlFrontmatter(fs.readFileSync(chapterPath, "utf8"))
	const povMatch = /@scene\b[\s\S]*?\bpov\s*[:=]([-a-zA-Z0-9_]+)/.exec(body)
	const pov = povMatch?.[1] || (typeof frontmatter.pov === "string" ? frontmatter.pov : null)
	const profilePath = pov ? join(novelRepo, "characters", pov, "profile.yaml") : null
	const characterProfile =
		profilePath && fs.existsSync(profilePath) ? fs.readFileSync(profilePath, "utf8") : null
	const trimmed = body.trim()
	let plan: Record<string, unknown>
	if (typeof frontmatter.plan === "object" && frontmatter.plan !== null) {
		plan = frontmatter.plan as Record<string, unknown>
	} else {
		plan = Object.fromEntries(
			Object.entries(frontmatter).filter(([key]) => !PLAN_EXCLUDED.includes(key)),
		)
	}
	return {
		novelRepo,
		chapterPath,
		chapterNumber: typeof frontmatter.chapter === "number" ? (frontmatter.chapter as number) : null,
		status: typeof frontmatter.status === "string" ? (frontmatter.status as string) : null,
		plan,
		pov,
		characterProfile,
		wordCountBefore: trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length,
		recapTail: readRecapTail(novelRepo),
	}
}

function parseYamlFrontmatter(content: string): [Record<string, unknown>, string] {
	const match = FRONTMATTER_RE.exec(content)
	if (!match || match[1] === undefined || match[2] === undefined) return [{}, content]
	let parsed: unknown
	try {
		parsed = yaml.load(match[1])
	} catch (err) {
		throw new Error(`Frontmatter YAML parse error: ${(err as Error).message}`)
	}
	return typeof parsed === "object" && parsed !== null
		? [parsed as Record<string, unknown>, match[2]]
		: [{}, match[2]]
}

export const isDraftable = (status: string | null): boolean =>
	status !== "approved" && status !== "canonized"
