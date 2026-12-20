/** Beats stage runner (`/novel beats`). Per design §4.3 / ADR-0014. */

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, localizedError } from "../i18n/index.ts"
import type { TemplateRef } from "../novel/schemas.ts"
import { parseFrontmatter } from "../workflow/status.ts"
import type { StageArtifactResult } from "./artifacts.ts"
import { loadBeatsReferences } from "./beats-corpus.ts"
import {
	allowedRefKeys,
	buildBibleSummary,
	completeStageYaml,
	gateDrafts,
	type Obj,
	type OutputErrorKey,
	readExcerpt,
	requireNonEmptyString,
	requireRecord,
	requireStringArray,
	resolveStageCtx,
	type StageRefs,
	truncate,
	validateRefs,
} from "./common.ts"

const MAX_OUTLINE_CHARS = 800
const MAX_STORY_LINES_CHARS = 600
const MAX_BIBLE_SUMMARY_CHARS = 500
const MAX_BATCH_CHAPTERS = 8
const INVALID: OutputErrorKey = "beats_invalid_output"
const REF_ERR = "beats_invalid_template_refs"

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
const LABELS = {
	en: {
		heading: (chapter: number, title: string) => `# Chapter ${chapter} Beat Sheet — ${title}`,
		colon: ":",
		names: "Objective|Conflict|Cast|Story lines|Beats|Foreshadowing|Plant|Payoff|(none)".split("|"),
	},
	zh: {
		heading: (chapter: number, title: string) => `# 第 ${chapter} 章拍表 —— ${title}`,
		colon: "：",
		names: "目标|冲突|出场人物|承接故事线|节拍|埋点与回收|埋点|回收|（无）".split("|"),
	},
}

export async function runNovelBeats(
	ctx: ExtensionContext,
	options: RunBeatsOptions = {},
): Promise<BeatsRunResult> {
	const { novelRepo, lang, model } = resolveStageCtx(ctx, options.language, "delegate_to_beats")
	const outlinePath = join(novelRepo, "story", "outline.md")
	if (!existsSync(outlinePath))
		localizedError(lang, "beats_outline_not_finalized", "story/outline.md missing")
	if (existsSync(`${outlinePath}.draft`))
		localizedError(lang, "beats_outline_not_finalized", "story/outline.md.draft pending")
	const chapters = resolveChapterNumbers(options, lang)
	const outlineText = readFileSync(outlinePath, "utf8")
	const structureId = extractStructureId(parseFrontmatter(outlineText).frontmatter.template_refs)
	const corpus = loadBeatsReferences(ctx.cwd, lang, structureId)
	if (!corpus)
		localizedError(lang, "beats_no_corpus", "story_lines structure or corpus unavailable")
	const storyLinesText =
		readExcerpt(join(novelRepo, "story", "story-lines.yaml"), MAX_STORY_LINES_CHARS) ?? ""
	const bibleSummary = buildBibleSummary(novelRepo, MAX_BIBLE_SUMMARY_CHARS)
	const refs = { novelRepo, lang, allowed: allowedRefKeys(corpus.references.candidates) }
	const basePacket = {
		outline: truncate(outlineText.trim(), MAX_OUTLINE_CHARS),
		storyLines: storyLinesText,
		bibleSummary,
		structure: corpus.structure,
		wikiReferences: corpus.references,
	}
	const artifacts: StageArtifactResult[] = []

	for (const chapter of chapters) {
		const packet = { stage: "beats", language: lang, chapter, ...basePacket }
		const root = await completeStageYaml(ctx, model, {
			stage: "beats",
			lang,
			packet,
			requestLabel: "Beats request:",
			schemaName: "chapter_beat",
			invalidKey: INVALID,
			signal: options.signal,
		})
		const parsed = parseBeatSheet(root, chapter, refs)
		const gated = await gateDrafts([buildDraft(parsed, refs)], options.injection)
		artifacts.push(...gated.artifacts)
		if (gated.rolledBack) return { novelRepo, language: lang, status: "rolled-back", artifacts }
	}
	return { novelRepo, language: lang, status: "approved", artifacts }
}

function resolveChapterNumbers(options: RunBeatsOptions, lang: Language): number[] {
	if (options.chapter !== undefined) {
		if (!Number.isInteger(options.chapter) || options.chapter < 1)
			localizedError(lang, INVALID, "chapter must be a positive integer")
		return [options.chapter]
	}
	const n = options.chapters ?? 1
	if (!Number.isInteger(n) || n < 1 || n > MAX_BATCH_CHAPTERS)
		localizedError(lang, INVALID, `chapters must be an integer between 1 and ${MAX_BATCH_CHAPTERS}`)
	return Array.from({ length: n }, (_, index) => index + 1)
}

function extractStructureId(raw: unknown): string | undefined {
	for (const item of Array.isArray(raw) ? raw : []) {
		if (typeof item !== "object" || item === null || Array.isArray(item)) continue
		const { table, id } = item as Obj
		if (table === "story_lines" && typeof id === "string" && id.length > 0) return id
	}
	return undefined
}

function parseBeatSheet(root: Obj, expectedChapter: number, refs: StageRefs): ParsedBeatSheet {
	const { lang, allowed } = refs
	const record = requireRecord(root.chapter_beat, 'missing "chapter_beat" object', lang, INVALID)
	const chapter = record.chapter
	if (typeof chapter !== "number" || !Number.isInteger(chapter) || chapter !== expectedChapter)
		localizedError(lang, INVALID, `"chapter_beat.chapter" must equal ${expectedChapter}`)
	const path = (name: string) => `chapter_beat.${name}`
	const title =
		record.title === undefined
			? `Chapter ${expectedChapter}`
			: requireNonEmptyString(record.title, path("title"), lang, INVALID)
	const fsRecord = requireRecord(
		record.foreshadowing,
		'"chapter_beat.foreshadowing" must be an object',
		lang,
		INVALID,
	)
	return {
		chapter: expectedChapter,
		title,
		objective: requireNonEmptyString(record.objective, path("objective"), lang, INVALID),
		conflict: requireNonEmptyString(record.conflict, path("conflict"), lang, INVALID),
		cast: requireStringArray(record.cast, path("cast"), lang, INVALID, false),
		storyLines: requireStringArray(record.story_lines, path("story_lines"), lang, INVALID, false),
		beats: requireStringArray(record.beats, path("beats"), lang, INVALID, false),
		plant: requireStringArray(fsRecord.plant, path("foreshadowing.plant"), lang, INVALID, true),
		payoff: requireStringArray(fsRecord.payoff, path("foreshadowing.payoff"), lang, INVALID, true),
		templateRefs: validateRefs(record.template_refs, allowed, "beats", lang, REF_ERR),
	}
}

function buildDraft(sheet: ParsedBeatSheet, refs: StageRefs) {
	const { novelRepo, lang } = refs
	const frontmatter = yaml.dump(
		{ chapter: sheet.chapter, template_refs: sheet.templateRefs },
		{ lineWidth: -1, noRefs: true },
	)
	const labels = LABELS[lang] ?? LABELS.en
	const [objective, conflict, cast, storyLines, beats, foreshadowing, plant, payoff, none] =
		labels.names
	const plantItems = sheet.plant.length === 0 ? none : sheet.plant.join(", ")
	const payoffItems = sheet.payoff.length === 0 ? none : sheet.payoff.join(", ")
	const body = [
		labels.heading(sheet.chapter, sheet.title),
		"",
		`- **${objective}${labels.colon}** ${sheet.objective}`,
		`- **${conflict}${labels.colon}** ${sheet.conflict}`,
		`- **${cast}${labels.colon}** ${sheet.cast.join(", ")}`,
		`- **${storyLines}${labels.colon}** ${sheet.storyLines.join(", ")}`,
		"",
		`## ${beats}`,
		"",
		...sheet.beats.map((beat, index) => `${index + 1}. ${beat}`),
		"",
		`## ${foreshadowing}`,
		"",
		`- **${plant}${labels.colon}** ${plantItems}`,
		`- **${payoff}${labels.colon}** ${payoffItems}`,
	].join("\n")
	const fileName = `chapter-${String(sheet.chapter).padStart(4, "0")}.md`
	return {
		draftPath: join(novelRepo, "story", "beats", `${fileName}.draft`),
		finalPath: join(novelRepo, "story", "beats", fileName),
		content: `---\n${frontmatter}---\n\n${body}\n`,
	}
}
