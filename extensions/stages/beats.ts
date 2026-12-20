/**
 * Beats stage runner (`/novel beats`). Per design §4.3 / ADR-0014.
 *
 * Requires a finalized `story/outline.md` before any LLM call. Loads
 * deterministic corpus candidates (the outline's `story_lines`
 * structure + up to 5 `scene_templates`), requests one beat sheet per
 * target chapter, validates Q44 `template_refs`, and gates each
 * `story/beats/chapter-NNNN.md` through the editor approval gate.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { DEFAULT_LANGUAGE, type Language, localizedError, resolveLanguage } from "../i18n/index.ts"
import { loadStagePrompt } from "../i18n/prompts.ts"
import type { TemplateRef } from "../novel/schemas.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { parseFrontmatter } from "../workflow/status.ts"
import { type DraftArtifact, gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { type BeatsCorpusResult, loadBeatsReferences } from "./beats-corpus.ts"
import { parseTemplateRefs } from "./template-refs.ts"

const MAX_OUTLINE_CHARS = 800
const MAX_STORY_LINES_CHARS = 600
const MAX_BIBLE_SUMMARY_CHARS = 500
const MAX_BATCH_CHAPTERS = 8

export interface BeatsRunResult {
	novelRepo: string
	language: Language
	status: "approved" | "rolled-back"
	artifacts: readonly StageArtifactResult[]
}

export interface RunBeatsOptions {
	chapter?: number
	chapters?: number
	language?: Language
	injection?: EditorInjection
	signal?: AbortSignal
}

interface ParsedBeatSheet {
	readonly chapter: number
	readonly title: string
	readonly objective: string
	readonly conflict: string
	readonly cast: readonly string[]
	readonly storyLines: readonly string[]
	readonly beats: readonly string[]
	readonly plant: readonly string[]
	readonly payoff: readonly string[]
	readonly templateRefs: readonly TemplateRef[]
}

interface BeatsLabels {
	readonly heading: (chapter: number, title: string) => string
	readonly colon: string
	readonly objective: string
	readonly conflict: string
	readonly cast: string
	readonly storyLines: string
	readonly beats: string
	readonly foreshadowing: string
	readonly plant: string
	readonly payoff: string
	readonly none: string
}

const EN_LABELS: BeatsLabels = {
	heading: (chapter, title) => `# Chapter ${chapter} Beat Sheet — ${title}`,
	colon: ":",
	objective: "Objective",
	conflict: "Conflict",
	cast: "Cast",
	storyLines: "Story lines",
	beats: "Beats",
	foreshadowing: "Foreshadowing",
	plant: "Plant",
	payoff: "Payoff",
	none: "(none)",
}

const ZH_LABELS: BeatsLabels = {
	heading: (chapter, title) => `# 第 ${chapter} 章拍表 —— ${title}`,
	colon: "：",
	objective: "目标",
	conflict: "冲突",
	cast: "出场人物",
	storyLines: "承接故事线",
	beats: "节拍",
	foreshadowing: "埋点与回收",
	plant: "埋点",
	payoff: "回收",
	none: "（无）",
}

export async function runNovelBeats(
	ctx: ExtensionContext,
	options: RunBeatsOptions = {},
): Promise<BeatsRunResult> {
	const novelRepo = resolveNovelRepo(ctx.cwd).path
	const lang = options.language ?? resolveLanguage(ctx, { cwd: ctx.cwd })
	const outlinePath = join(novelRepo, "story", "outline.md")
	assertOutlineFinalized(novelRepo, lang)
	if (!ctx.model) {
		localizedError(DEFAULT_LANGUAGE, "editor_no_model", "delegate_to_beats")
	}
	const model = ctx.model
	const chapters = resolveChapterNumbers(options, lang)
	const outlineText = readFileSync(outlinePath, "utf8")
	const { frontmatter } = parseFrontmatter(outlineText)
	const structureId = extractStructureId(frontmatter.template_refs)
	const corpus = loadBeatsReferences(ctx.cwd, lang, structureId)
	if (!corpus) {
		localizedError(lang, "beats_no_corpus", "story_lines structure or corpus unavailable")
	}
	const storyLinesText = readOptionalExcerpt(join(novelRepo, "story", "story-lines.yaml"))
	const bibleSummary = buildBibleSummary(novelRepo)
	const systemPrompt = loadStagePrompt("beats", lang)
	const allowed = new Set(corpus.references.candidates.map((c) => `${c.table}\u0000${c.id}`))

	const artifacts: StageArtifactResult[] = []
	for (const chapterNumber of chapters) {
		const packet = buildPacket({
			lang,
			chapterNumber,
			outlineText,
			storyLinesText,
			bibleSummary,
			corpus,
		})
		const text = await requestBeatsOutput(ctx, model, lang, systemPrompt, packet, options.signal)
		const parsed = parseBeatSheet(text, chapterNumber, lang, allowed)
		const draft = buildDraft(novelRepo, chapterNumber, lang, parsed)
		const gated = await gateArtifact(draft, options.injection)
		artifacts.push(gated.result)
		if (gated.wasRolledBack) {
			return { novelRepo, language: lang, status: "rolled-back", artifacts }
		}
	}
	return { novelRepo, language: lang, status: "approved", artifacts }
}

function assertOutlineFinalized(novelRepo: string, lang: Language): void {
	const outlinePath = join(novelRepo, "story", "outline.md")
	if (!existsSync(outlinePath)) {
		localizedError(lang, "beats_outline_not_finalized", "story/outline.md missing")
	}
	if (existsSync(`${outlinePath}.draft`)) {
		localizedError(lang, "beats_outline_not_finalized", "story/outline.md.draft pending")
	}
}

function resolveChapterNumbers(options: RunBeatsOptions, lang: Language): number[] {
	if (options.chapter !== undefined) {
		if (!Number.isInteger(options.chapter) || options.chapter < 1) {
			localizedError(lang, "beats_invalid_output", "chapter must be a positive integer")
		}
		return [options.chapter]
	}
	const n = options.chapters ?? 1
	if (!Number.isInteger(n) || n < 1 || n > MAX_BATCH_CHAPTERS) {
		localizedError(
			lang,
			"beats_invalid_output",
			`chapters must be an integer between 1 and ${MAX_BATCH_CHAPTERS}`,
		)
	}
	return Array.from({ length: n }, (_, index) => index + 1)
}

function extractStructureId(raw: unknown): string | undefined {
	if (!Array.isArray(raw)) return undefined
	for (const item of raw) {
		if (typeof item !== "object" || item === null || Array.isArray(item)) continue
		const entry = item as Record<string, unknown>
		if (entry.table === "story_lines" && typeof entry.id === "string" && entry.id.length > 0) {
			return entry.id
		}
	}
	return undefined
}

function readOptionalExcerpt(path: string): string {
	if (!existsSync(path)) return ""
	return readFileSync(path, "utf8").trim()
}

function buildBibleSummary(novelRepo: string): string {
	const parts: string[] = []
	const world = readOptionalExcerpt(join(novelRepo, "world", "world.md"))
	const politics = readOptionalExcerpt(join(novelRepo, "world", "politics.md"))
	if (world.length > 0) parts.push(world)
	if (politics.length > 0) parts.push(politics)
	const characterIds = readCharacterIds(novelRepo)
	if (characterIds.length > 0) parts.push(`characters: ${characterIds.join(", ")}`)
	return truncate(parts.join("\n"), MAX_BIBLE_SUMMARY_CHARS)
}

function readCharacterIds(novelRepo: string): string[] {
	const root = join(novelRepo, "characters")
	if (!existsSync(root)) return []
	return readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "profile.yaml")))
		.map((entry) => entry.name)
		.sort()
}

function buildPacket(input: {
	readonly lang: Language
	readonly chapterNumber: number
	readonly outlineText: string
	readonly storyLinesText: string
	readonly bibleSummary: string
	readonly corpus: BeatsCorpusResult
}): Record<string, unknown> {
	const { lang, chapterNumber, outlineText, storyLinesText, bibleSummary, corpus } = input
	return {
		stage: "beats",
		language: lang,
		chapter: chapterNumber,
		outline: truncate(outlineText.trim(), MAX_OUTLINE_CHARS),
		storyLines: truncate(storyLinesText, MAX_STORY_LINES_CHARS),
		bibleSummary,
		structure: {
			id: corpus.structure.id,
			title: corpus.structure.title,
			content: corpus.structure.content,
		},
		wikiReferences: corpus.references,
	}
}

async function requestBeatsOutput(
	ctx: ExtensionContext,
	model: NonNullable<ExtensionContext["model"]>,
	lang: Language,
	systemPrompt: string,
	packet: Record<string, unknown>,
	signal: AbortSignal | undefined,
): Promise<string> {
	const userMessage = buildUserMessage(lang, packet)
	const completion = await ctx.modelRegistry.complete(
		model,
		{
			systemPrompt,
			messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
		},
		{ signal },
	)
	return completion.content
		.filter((block: { type: string }) => block.type === "text")
		.map((block: { type: string; text?: string }) => block.text ?? "")
		.join("")
}

function buildUserMessage(lang: Language, packet: Record<string, unknown>): string {
	const closing =
		lang === "zh"
			? "只输出一个 ```yaml 围栏块，内含 `chapter_beat` 的 Output Schema 结构；不要任何其他文字。"
			: "Return ONLY one ```yaml fenced block containing the `chapter_beat` structure per the Output Schema. No other text."
	return [
		`Working language: ${lang}`,
		"",
		"Beats request:",
		"",
		"```json",
		JSON.stringify(packet, null, 2),
		"```",
		"",
		closing,
	].join("\n")
}

function parseBeatSheet(
	text: string,
	expectedChapter: number,
	lang: Language,
	allowed: ReadonlySet<string>,
): ParsedBeatSheet {
	const yamlBody = extractYamlBlock(text)
	if (!yamlBody) {
		localizedError(lang, "beats_invalid_output", "missing ```yaml fenced block")
	}
	let parsed: unknown = null
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		localizedError(lang, "beats_invalid_output", `YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		localizedError(lang, "beats_invalid_output", "output must be a YAML object")
	}
	const root = parsed as Record<string, unknown>
	const beat = root.chapter_beat
	if (typeof beat !== "object" || beat === null || Array.isArray(beat)) {
		localizedError(lang, "beats_invalid_output", 'missing "chapter_beat" object')
	}
	const record = beat as Record<string, unknown>
	const chapter = record.chapter
	if (typeof chapter !== "number" || !Number.isInteger(chapter) || chapter !== expectedChapter) {
		localizedError(
			lang,
			"beats_invalid_output",
			`"chapter_beat.chapter" must equal ${expectedChapter}`,
		)
	}
	const title =
		record.title === undefined
			? `Chapter ${expectedChapter}`
			: requireNonEmptyString(record.title, "chapter_beat.title", lang)
	const objective = requireNonEmptyString(record.objective, "chapter_beat.objective", lang)
	const conflict = requireNonEmptyString(record.conflict, "chapter_beat.conflict", lang)
	const cast = requireStringArray(record.cast, "chapter_beat.cast", lang, false)
	const storyLines = requireStringArray(record.story_lines, "chapter_beat.story_lines", lang, false)
	const beats = requireStringArray(record.beats, "chapter_beat.beats", lang, false)
	const foreshadowing = record.foreshadowing
	if (typeof foreshadowing !== "object" || foreshadowing === null || Array.isArray(foreshadowing)) {
		localizedError(lang, "beats_invalid_output", '"chapter_beat.foreshadowing" must be an object')
	}
	const fsRecord = foreshadowing as Record<string, unknown>
	const plant = requireStringArray(fsRecord.plant, "chapter_beat.foreshadowing.plant", lang, true)
	const payoff = requireStringArray(
		fsRecord.payoff,
		"chapter_beat.foreshadowing.payoff",
		lang,
		true,
	)
	const templateRefs = parseTemplateRefs(record.template_refs, allowed)
	if (!templateRefs) {
		localizedError(lang, "beats_invalid_template_refs", "beats")
	}
	return {
		chapter: expectedChapter,
		title,
		objective,
		conflict,
		cast,
		storyLines,
		beats,
		plant,
		payoff,
		templateRefs,
	}
}

function requireNonEmptyString(value: unknown, field: string, lang: Language): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		localizedError(lang, "beats_invalid_output", `"${field}" must be a non-empty string`)
	}
	return value
}

function requireStringArray(
	raw: unknown,
	field: string,
	lang: Language,
	allowEmpty: boolean,
): string[] {
	if (!Array.isArray(raw) || (!allowEmpty && raw.length === 0)) {
		localizedError(
			lang,
			"beats_invalid_output",
			`"${field}" must be ${allowEmpty ? "an array" : "a non-empty array"}`,
		)
	}
	const out: string[] = []
	for (const item of raw) {
		if (typeof item !== "string" || item.trim().length === 0) {
			localizedError(lang, "beats_invalid_output", `"${field}" entries must be non-empty strings`)
		}
		out.push(item)
	}
	return out
}

function buildDraft(
	novelRepo: string,
	chapterNumber: number,
	lang: Language,
	sheet: ParsedBeatSheet,
): DraftArtifact {
	const frontmatter = yaml.dump(
		{ chapter: chapterNumber, template_refs: sheet.templateRefs },
		{ lineWidth: -1, noRefs: true },
	)
	const labels = lang === "zh" ? ZH_LABELS : EN_LABELS
	const body = renderBeatSheetBody(labels, sheet)
	const fileName = `chapter-${String(chapterNumber).padStart(4, "0")}.md`
	return {
		draftPath: join(novelRepo, "story", "beats", `${fileName}.draft`),
		finalPath: join(novelRepo, "story", "beats", fileName),
		content: `---\n${frontmatter}---\n\n${body}\n`,
	}
}

function renderBeatSheetBody(labels: BeatsLabels, sheet: ParsedBeatSheet): string {
	const colon = labels.colon
	const listOrNone = (items: readonly string[]): string =>
		items.length === 0 ? labels.none : items.join(", ")
	const lines = [
		labels.heading(sheet.chapter, sheet.title),
		"",
		`- **${labels.objective}${colon}** ${sheet.objective}`,
		`- **${labels.conflict}${colon}** ${sheet.conflict}`,
		`- **${labels.cast}${colon}** ${sheet.cast.join(", ")}`,
		`- **${labels.storyLines}${colon}** ${sheet.storyLines.join(", ")}`,
		"",
		`## ${labels.beats}`,
		"",
		...sheet.beats.map((beat, index) => `${index + 1}. ${beat}`),
		"",
		`## ${labels.foreshadowing}`,
		"",
		`- **${labels.plant}${colon}** ${listOrNone(sheet.plant)}`,
		`- **${labels.payoff}${colon}** ${listOrNone(sheet.payoff)}`,
	]
	return lines.join("\n")
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? text.slice(0, limit) : text
}
