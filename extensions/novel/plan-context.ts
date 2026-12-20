/** Planner scene-context composer: novel-wide state for chapter planning. */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { listApprovedChapters } from "./continuity.ts"

interface PlanBase {
	readonly novelRepo: string
	readonly characterProfiles: Record<string, string>
	readonly characterArcs: Record<string, string>
	readonly activeStoryLines: readonly string[]
	readonly lastProseTail: string | null
	readonly approvedChapterCount: number
	readonly wikiReferences?: WikiResult | null
	readonly wikiWarning?: string | null
}
export interface BatchChapterEntry {
	readonly chapterPath: string
	readonly chapterNumber: number | null
	readonly existingPlan: Record<string, unknown> | null
}
export interface PlanRequest extends PlanBase, BatchChapterEntry {}
export interface BatchPlanRequest extends PlanBase {
	readonly chapters: readonly BatchChapterEntry[]
}

const STORY_LINE_INDEX = "story/story-lines.yaml"
const CHARACTERS_DIR = "characters"
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?([\s\S]*)$/

function parseYamlFrontmatter(content: string): [Record<string, unknown>, string] {
	const m = FRONTMATTER_RE.exec(content)
	if (!m || m[1] === undefined || m[2] === undefined) return [{}, content]
	let parsed: unknown
	try {
		parsed = yaml.load(m[1])
	} catch {
		parsed = null
	}
	return typeof parsed === "object" && parsed !== null
		? [parsed as Record<string, unknown>, m[2]]
		: [{}, m[2]]
}

function readChapterEntry(chapterPath: string, label: string): BatchChapterEntry {
	if (!existsSync(chapterPath)) throw new Error(`${label}: chapter file not found: ${chapterPath}`)
	const [frontmatter] = parseYamlFrontmatter(readFileSync(chapterPath, "utf8"))
	const plan = frontmatter.plan
	return {
		chapterPath,
		chapterNumber: typeof frontmatter.chapter === "number" ? (frontmatter.chapter as number) : null,
		existingPlan:
			typeof plan === "object" && plan !== null ? (plan as Record<string, unknown>) : null,
	}
}

function readCharacterFiles(novelRepo: string, filename: string): Record<string, string> {
	const dir = join(novelRepo, CHARACTERS_DIR)
	let names: readonly string[]
	try {
		names = readdirSync(dir)
	} catch {
		return {}
	}
	const out: Record<string, string> = {}
	for (const name of names) {
		const file = join(dir, name, filename)
		if (existsSync(file)) out[name] = readFileSync(file, "utf8")
	}
	return out
}

export function readStoryLines(novelRepo: string): {
	activeStoryLines: readonly string[]
	storyLineIndex: readonly string[]
} {
	const path = join(novelRepo, STORY_LINE_INDEX)
	let parsed: unknown
	try {
		parsed = existsSync(path) ? yaml.load(readFileSync(path, "utf8")) : null
	} catch {
		parsed = null
	}
	const lines =
		typeof parsed === "object" && parsed !== null && "lines" in parsed ? parsed.lines : undefined
	if (!Array.isArray(lines)) return { activeStoryLines: [], storyLineIndex: [] }
	const entries = lines.filter(
		(l): l is { id?: unknown; active?: boolean; intent?: unknown } =>
			typeof l === "object" && l !== null && "id" in l,
	)
	return {
		activeStoryLines: entries.filter((l) => l.active !== false).map((l) => l.id as string),
		storyLineIndex: entries
			.filter((l) => typeof l.id === "string")
			.map((l) => `${l.id}: ${l.intent ?? "(no intent)"}`),
	}
}

function readLastProseTail(
	approved: readonly { readonly chapterPath: string; readonly body: string }[],
	currentPath: string,
): string | null {
	const last = approved[approved.length - 1]
	return !last || last.chapterPath === currentPath ? null : last.body.slice(-500)
}

const resolveChapterPath = (novelRepo: string, input: string): string =>
	input.startsWith("/") ? input : join(novelRepo, "chapters", input)

export function composePlanRequest(options: {
	readonly chapterPath: string
	readonly cwd: string
}): PlanRequest {
	const novelRepo = resolveNovelRepo(options.cwd).path
	const chapterPath = resolveChapterPath(novelRepo, options.chapterPath)
	const entry = readChapterEntry(chapterPath, "composePlanRequest")
	const approved = listApprovedChapters(novelRepo)
	return {
		novelRepo,
		...entry,
		characterProfiles: readCharacterFiles(novelRepo, "profile.yaml"),
		characterArcs: readCharacterFiles(novelRepo, "arc.yaml"),
		activeStoryLines: readStoryLines(novelRepo).activeStoryLines,
		lastProseTail: readLastProseTail(approved, chapterPath),
		approvedChapterCount: approved.length,
	}
}

/** Multi-chapter plan composer (ADR-0009 Q25): resolves novel-wide state once. */
export function composeBatchPlanRequest(options: {
	readonly chapterPaths: readonly string[]
	readonly cwd: string
}): BatchPlanRequest {
	if (options.chapterPaths.length === 0) {
		throw new Error("composeBatchPlanRequest: chapterPaths must contain at least one path")
	}
	const novelRepo = resolveNovelRepo(options.cwd).path
	const characterProfiles = readCharacterFiles(novelRepo, "profile.yaml")
	const characterArcs = readCharacterFiles(novelRepo, "arc.yaml")
	const activeStoryLines = readStoryLines(novelRepo).activeStoryLines
	const approved = listApprovedChapters(novelRepo)
	const chapters: BatchChapterEntry[] = []
	let lastProseTail: string | null = null
	for (const inputPath of options.chapterPaths) {
		const chapterPath = resolveChapterPath(novelRepo, inputPath)
		chapters.push(readChapterEntry(chapterPath, "composeBatchPlanRequest"))
		if (lastProseTail === null) lastProseTail = readLastProseTail(approved, chapterPath)
	}
	return {
		novelRepo,
		chapters,
		characterProfiles,
		characterArcs,
		activeStoryLines,
		lastProseTail,
		approvedChapterCount: approved.length,
	}
}
