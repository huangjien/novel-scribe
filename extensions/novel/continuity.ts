/**
 * Continuity — canonical consistency primitives. Reader knowledge derives from
 * approved prose; character knowledge adds authored overrides; world truth is authored.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { parseFrontmatter } from "../workflow/status.ts"

export interface ChapterContent {
	readonly chapterPath: string
	readonly chapterNumber: number | null
	readonly status: string | null
	readonly language: string | null
	readonly body: string
	readonly sceneIds: readonly string[]
}

export interface CharacterBeliefProfile {
	readonly believes: readonly string[]
	readonly authored_overrides: readonly string[]
}

export interface CharacterBeliefsFile {
	readonly characters: Record<string, CharacterBeliefProfile>
}

export interface WorldTruthFile {
	readonly truths: readonly string[]
}

export interface DivergenceReport {
	readonly character: string
	readonly belief: string
	readonly type: "authored-no-derived" | "derived-no-authored"
	readonly at_chapter: number
}

export interface CharacterArc {
	readonly character_id: string
	readonly stage: string
	readonly current: string | null
	readonly start: string | null
	readonly end: string | null
	readonly beats: readonly string[]
}

export interface ArcStageDivergence {
	readonly character: string
	readonly plan_stage: string
	readonly arc_stage: string
	readonly chapter: number | null
	readonly chapter_path: string
}

const SCENE_RE =
	/@scene\b[^\n]*?\bid\s*[:=]\s*([-a-zA-Z0-9_]+)[^\n]*?\bpov\s*[:=]\s*([-a-zA-Z0-9_]+)/g

export function parseScenesFromBody(body: string): { readonly id: string; readonly pov: string }[] {
	return [...body.matchAll(new RegExp(SCENE_RE.source, "g"))].flatMap((match) =>
		match[1] !== undefined && match[2] !== undefined ? [{ id: match[1], pov: match[2] }] : [],
	)
}

interface CachedFile {
	readonly mtimeMs: number
	readonly size: number
	readonly text: string
}

const fileCache = new Map<string, CachedFile>()

function readCached(path: string): CachedFile | null {
	let stats: { mtimeMs: number; size: number }
	try {
		stats = statSync(path)
	} catch {
		return null
	}
	const cached = fileCache.get(path)
	if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return cached
	let text: string
	try {
		text = readFileSync(path, "utf8")
	} catch {
		return null
	}
	const entry = { mtimeMs: stats.mtimeMs, size: stats.size, text }
	fileCache.set(path, entry)
	return entry
}

function chapterEntries(novelRepo: string): readonly { path: string; text: string }[] {
	const dir = join(novelRepo, "chapters")
	if (!existsSync(dir)) return []
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md"))
		.sort()
		.flatMap((file) => {
			const path = join(dir, file)
			const cached = readCached(path)
			return cached ? [{ path, text: cached.text }] : []
		})
}

export function listApprovedChapters(novelRepo: string): ChapterContent[] {
	return chapterEntries(novelRepo).flatMap(({ path, text }) => {
		const { frontmatter, body } = parseFrontmatter(text)
		const status = typeof frontmatter.status === "string" ? frontmatter.status : null
		if (status !== "approved" && status !== "canonized") return []
		const scenes = parseScenesFromBody(body)
		return [
			{
				chapterPath: path,
				chapterNumber: typeof frontmatter.chapter === "number" ? frontmatter.chapter : null,
				status,
				language: typeof frontmatter.language === "string" ? frontmatter.language : null,
				body,
				sceneIds: scenes.map((scene) => scene.id),
			},
		]
	})
}

function readYamlObject(path: string): Record<string, unknown> | null {
	const cached = existsSync(path) ? readCached(path) : null
	if (!cached) return null
	try {
		const parsed: unknown = yaml.load(cached.text)
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null
	} catch {
		return null
	}
}

export function readCharacterBeliefs(novelRepo: string): CharacterBeliefsFile {
	const raw = readYamlObject(join(novelRepo, "state", "character-beliefs.yaml"))
	const source = raw?.characters
	if (typeof source !== "object" || source === null) return { characters: {} }
	const characters: Record<string, CharacterBeliefProfile> = {}
	for (const [name, profile] of Object.entries(source as Record<string, unknown>)) {
		if (typeof profile !== "object" || profile === null) continue
		const value = profile as { believes?: unknown; authored_overrides?: unknown }
		characters[name] = {
			believes: stringArray(value.believes),
			authored_overrides: stringArray(value.authored_overrides),
		}
	}
	return { characters }
}

export function readCharacterArcs(novelRepo: string): Record<string, CharacterArc> {
	const dir = join(novelRepo, "characters")
	if (!existsSync(dir)) return {}
	const out: Record<string, CharacterArc> = {}
	for (const name of readdirSync(dir).sort()) {
		const raw = readYamlObject(join(dir, name, "arc.yaml"))
		if (!raw || typeof raw.stage !== "string" || raw.stage.trim().length === 0) continue
		out[name] = {
			character_id: typeof raw.character_id === "string" ? raw.character_id : name,
			stage: raw.stage,
			current: typeof raw.current === "string" ? raw.current : null,
			start: typeof raw.start === "string" ? raw.start : null,
			end: typeof raw.end === "string" ? raw.end : null,
			beats: stringArray(raw.beats),
		}
	}
	return out
}

export function readWorldTruth(novelRepo: string): WorldTruthFile {
	const raw = readYamlObject(join(novelRepo, "state", "world-truth.yaml"))
	return { truths: stringArray(raw?.truths) }
}

export function deriveReaderKnowledgeAt(novelRepo: string, chapterIndex: number): string[] {
	const facts = new Set<string>()
	for (const chapter of listApprovedChapters(novelRepo)) {
		if (chapter.chapterNumber === null) continue
		if (chapter.chapterNumber > chapterIndex) break
		for (const id of chapter.sceneIds) facts.add(id)
	}
	return [...facts]
}

export function deriveCharacterKnowledgeAt(
	novelRepo: string,
	chapterIndex: number,
	character: string,
): string[] {
	const facts = collectDerivedByCharacter(novelRepo, chapterIndex).get(character)
	return facts ? [...facts] : []
}

function collectDerivedByCharacter(
	novelRepo: string,
	chapterIndex: number,
): Map<string, Set<string>> {
	const map = new Map<string, Set<string>>()
	for (const chapter of listApprovedChapters(novelRepo)) {
		if (chapter.chapterNumber === null || chapter.chapterNumber > chapterIndex) continue
		for (const scene of parseScenesFromBody(chapter.body)) {
			const set = map.get(scene.pov) ?? new Set<string>()
			set.add(scene.id)
			map.set(scene.pov, set)
		}
	}
	return map
}

export function findDivergences(
	novelRepo: string,
	chapterIndex: number = Number.POSITIVE_INFINITY,
): DivergenceReport[] {
	const entries = Object.entries(readCharacterBeliefs(novelRepo).characters)
	if (entries.length === 0) return []
	const derived = collectDerivedByCharacter(novelRepo, chapterIndex)
	return entries.flatMap(([character, profile]) =>
		profile.authored_overrides
			.filter((belief) => !derived.get(character)?.has(belief))
			.map((belief) => ({
				character,
				belief,
				type: "authored-no-derived" as const,
				at_chapter: chapterIndex,
			})),
	)
}

function arcDivergencesForChapter(
	path: string,
	text: string,
	arcs: Record<string, CharacterArc>,
	chapterIndex: number,
): ArcStageDivergence[] {
	const { frontmatter } = parseFrontmatter(text)
	const status = typeof frontmatter.status === "string" ? frontmatter.status : null
	if (status === "approved" || status === "canonized") return []
	const chapter =
		typeof frontmatter.chapter === "number"
			? frontmatter.chapter
			: chapterNumberFromFile(path.split(/[\\/]/).pop() ?? "")
	if (chapter !== null && chapter > chapterIndex) return []
	const plan = frontmatter.plan
	if (typeof plan !== "object" || plan === null || Array.isArray(plan)) return []
	const states = (plan as Record<string, unknown>).character_states
	if (typeof states !== "object" || states === null || Array.isArray(states)) return []
	return Object.entries(states as Record<string, unknown>).flatMap(([character, rawStage]) => {
		if (typeof rawStage !== "string" || rawStage.trim().length === 0) return []
		const arc = arcs[character]
		if (!arc || arc.stage === rawStage) return []
		return [{ character, plan_stage: rawStage, arc_stage: arc.stage, chapter, chapter_path: path }]
	})
}

export function findArcStageDivergences(
	novelRepo: string,
	chapterIndex: number = Number.POSITIVE_INFINITY,
): ArcStageDivergence[] {
	const arcs = readCharacterArcs(novelRepo)
	if (Object.keys(arcs).length === 0) return []
	return chapterEntries(novelRepo).flatMap(({ path, text }) =>
		arcDivergencesForChapter(path, text, arcs, chapterIndex),
	)
}

function chapterNumberFromFile(file: string): number | null {
	const match = /^(\d+)\.md$/.exec(file)
	if (!match?.[1]) return null
	const value = Number.parseInt(match[1], 10)
	return Number.isInteger(value) ? value : null
}

function stringArray(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []
}
