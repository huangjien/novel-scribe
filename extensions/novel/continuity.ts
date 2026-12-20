/**
 * Continuity — canonical consistency primitives. Per Q3 worldview:
 *   - Reader knowledge is pure derivation from approved prose.
 *   - Character knowledge is POV-scene-derived by default, with
 *     authored overrides via `state/character-beliefs.yaml`.
 *   - World truth lives in `state/world-truth.yaml` (authored only).
 *
 * Phase 4 reads-only scope: derive facts from approved chapters +
 * read authored files. Mutations (`canon_propose` writing back) land
 * in Phase 5.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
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

// --- Reading helpers ---

const SCENE_RE =
	/@scene\b[^\n]*?\bid\s*[:=]\s*([-a-zA-Z0-9_]+)[^\n]*?\bpov\s*[:=]\s*([-a-zA-Z0-9_]+)/g

export function parseScenesFromBody(body: string): {
	readonly id: string
	readonly pov: string
}[] {
	const result: { id: string; pov: string }[] = []
	const re = new RegExp(SCENE_RE.source, "g")
	for (const match of body.matchAll(re)) {
		const id = match[1]
		const pov = match[2]
		if (id === undefined || pov === undefined) continue
		result.push({ id, pov })
	}
	return result
}

export function listApprovedChapters(novelRepo: string): ChapterContent[] {
	const chaptersDir = join(novelRepo, "chapters")
	if (!existsSync(chaptersDir)) return []
	const files = readdirSync(chaptersDir)
		.filter((f) => f.endsWith(".md"))
		.sort()
	const out: ChapterContent[] = []
	for (const file of files) {
		const path = join(chaptersDir, file)
		const raw = readFileSync(path, "utf8")
		const { frontmatter, body } = parseFrontmatter(raw)
		const status = typeof frontmatter.status === "string" ? (frontmatter.status as string) : null
		if (status !== "approved" && status !== "canonized") continue
		const scenes = parseScenesFromBody(body)
		out.push({
			chapterPath: path,
			chapterNumber:
				typeof frontmatter.chapter === "number" ? (frontmatter.chapter as number) : null,
			status,
			language: typeof frontmatter.language === "string" ? (frontmatter.language as string) : null,
			body,
			sceneIds: scenes.map((s) => s.id),
		})
	}
	return out
}

export function readCharacterBeliefs(novelRepo: string): CharacterBeliefsFile {
	const path = join(novelRepo, "state", "character-beliefs.yaml")
	if (!existsSync(path)) return { characters: {} }
	let parsed: unknown
	try {
		parsed = yaml.load(readFileSync(path, "utf8"))
	} catch {
		return { characters: {} }
	}
	if (typeof parsed !== "object" || parsed === null) {
		return { characters: {} }
	}
	const raw = parsed as { characters?: unknown }
	if (typeof raw.characters !== "object" || raw.characters === null) {
		return { characters: {} }
	}
	const characters: Record<string, CharacterBeliefProfile> = {}
	for (const [name, profile] of Object.entries(raw.characters as Record<string, unknown>)) {
		if (typeof profile !== "object" || profile === null) continue
		const p = profile as { believes?: unknown; authored_overrides?: unknown }
		characters[name] = {
			believes: stringArray(p.believes),
			authored_overrides: stringArray(p.authored_overrides),
		}
	}
	return { characters }
}

export function readCharacterArcs(novelRepo: string): Record<string, CharacterArc> {
	const dir = join(novelRepo, "characters")
	if (!existsSync(dir)) return {}
	const out: Record<string, CharacterArc> = {}
	for (const name of readdirSync(dir).sort()) {
		const arc = parseArcFile(join(dir, name, "arc.yaml"), name)
		if (arc) out[name] = arc
	}
	return out
}

function parseArcFile(path: string, name: string): CharacterArc | null {
	if (!existsSync(path)) return null
	let parsed: unknown
	try {
		parsed = yaml.load(readFileSync(path, "utf8"))
	} catch {
		return null
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null
	const raw = parsed as Record<string, unknown>
	if (typeof raw.stage !== "string" || raw.stage.trim().length === 0) return null
	return {
		character_id: typeof raw.character_id === "string" ? raw.character_id : name,
		stage: raw.stage,
		current: typeof raw.current === "string" ? raw.current : null,
		start: typeof raw.start === "string" ? raw.start : null,
		end: typeof raw.end === "string" ? raw.end : null,
		beats: stringArray(raw.beats),
	}
}

export function readWorldTruth(novelRepo: string): WorldTruthFile {
	const path = join(novelRepo, "state", "world-truth.yaml")
	if (!existsSync(path)) return { truths: [] }
	let parsed: unknown
	try {
		parsed = yaml.load(readFileSync(path, "utf8"))
	} catch {
		return { truths: [] }
	}
	if (typeof parsed !== "object" || parsed === null) {
		return { truths: [] }
	}
	const raw = parsed as { truths?: unknown }
	return { truths: stringArray(raw.truths) }
}

// --- Derivation ---

/** All fact IDs the reader knows after reading up through `chapterIndex` (inclusive). */
export function deriveReaderKnowledgeAt(novelRepo: string, chapterIndex: number): string[] {
	const facts = new Set<string>()
	for (const chapter of listApprovedChapters(novelRepo)) {
		if (chapter.chapterNumber === null) continue
		if (chapter.chapterNumber > chapterIndex) break
		for (const id of chapter.sceneIds) facts.add(id)
	}
	return [...facts]
}

/** Fact IDs that `character` has POV-witnessed up through `chapterIndex` (inclusive). */
export function deriveCharacterKnowledgeAt(
	novelRepo: string,
	chapterIndex: number,
	character: string,
): string[] {
	const facts = new Set<string>()
	for (const chapter of listApprovedChapters(novelRepo)) {
		if (chapter.chapterNumber === null) continue
		if (chapter.chapterNumber > chapterIndex) break
		const scenes = parseScenesFromBody(chapter.body)
		for (const scene of scenes) {
			if (scene.pov === character) facts.add(scene.id)
		}
	}
	return [...facts]
}

/** Find authored beliefs with no derivation evidence, or derived scenes with no authored belief. */
export function findDivergences(
	novelRepo: string,
	chapterIndex: number = Number.POSITIVE_INFINITY,
): DivergenceReport[] {
	const authored = readCharacterBeliefs(novelRepo)
	const out: DivergenceReport[] = []
	for (const [character, profile] of Object.entries(authored.characters)) {
		const derived = new Set(deriveCharacterKnowledgeAt(novelRepo, chapterIndex, character))
		for (const belief of profile.authored_overrides) {
			if (!derived.has(belief)) {
				out.push({
					character,
					belief,
					type: "authored-no-derived",
					at_chapter: chapterIndex,
				})
			}
		}
	}
	return out
}

/**
 * Compare a chapter plan's `character_states` (stage recorded at planning time)
 * against the current `characters/<id>/arc.yaml` stage. Skips approved/canonized
 * chapters: their prose is history; only active plans can be stale.
 */
export function findArcStageDivergences(
	novelRepo: string,
	chapterIndex: number = Number.POSITIVE_INFINITY,
): ArcStageDivergence[] {
	const arcs = readCharacterArcs(novelRepo)
	if (Object.keys(arcs).length === 0) return []
	const chaptersDir = join(novelRepo, "chapters")
	if (!existsSync(chaptersDir)) return []
	const out: ArcStageDivergence[] = []
	const files = readdirSync(chaptersDir)
		.filter((f) => f.endsWith(".md"))
		.sort()
	for (const file of files) {
		const chapterPath = join(chaptersDir, file)
		const { frontmatter } = parseFrontmatter(readFileSync(chapterPath, "utf8"))
		const status = typeof frontmatter.status === "string" ? frontmatter.status : null
		if (status === "approved" || status === "canonized") continue
		const chapter =
			typeof frontmatter.chapter === "number" ? frontmatter.chapter : chapterNumberFromFile(file)
		if (chapter !== null && chapter > chapterIndex) continue
		out.push(...arcDivergencesFromPlan(frontmatter.plan, arcs, chapter, chapterPath))
	}
	return out
}

function arcDivergencesFromPlan(
	plan: unknown,
	arcs: Record<string, CharacterArc>,
	chapter: number | null,
	chapterPath: string,
): ArcStageDivergence[] {
	if (typeof plan !== "object" || plan === null || Array.isArray(plan)) return []
	const states = (plan as Record<string, unknown>).character_states
	if (typeof states !== "object" || states === null || Array.isArray(states)) return []
	const out: ArcStageDivergence[] = []
	for (const [character, rawStage] of Object.entries(states as Record<string, unknown>)) {
		if (typeof rawStage !== "string" || rawStage.trim().length === 0) continue
		const arc = arcs[character]
		if (!arc || arc.stage === rawStage) continue
		out.push({
			character,
			plan_stage: rawStage,
			arc_stage: arc.stage,
			chapter,
			chapter_path: chapterPath,
		})
	}
	return out
}

// --- Internal ---

function chapterNumberFromFile(file: string): number | null {
	const match = /^(\d+)\.md$/.exec(file)
	if (!match?.[1]) return null
	const value = Number.parseInt(match[1], 10)
	return Number.isInteger(value) ? value : null
}

function stringArray(value: unknown): string[] {
	if (value === undefined) return []
	if (!Array.isArray(value)) return []
	return value.filter((x): x is string => typeof x === "string")
}
