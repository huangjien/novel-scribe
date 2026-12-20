/** Outline stage runner (`/novel outline`). Per design §4.2 / ADR-0014. */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, localizedError } from "../i18n/index.ts"
import type { StoryLine, StoryLineKind, TemplateRef } from "../novel/schemas.ts"
import { lookupWstPrompt } from "../wiki/prompt.ts"
import type { StageArtifactResult } from "./artifacts.ts"
import {
	allowedRefKeys,
	completeStageYaml,
	gateDrafts,
	type Obj,
	type OutputErrorKey,
	readCharacterIds,
	readExcerpt,
	readOptionalExcerpt,
	requireNonEmptyString,
	requireRecord,
	resolveStageCtx,
	validateRefs,
} from "./common.ts"
import { loadOutlineStructure, type OutlineStructure } from "./outline-corpus.ts"

export interface OutlineRunResult {
	novelRepo: string
	language: Language
	status: "approved" | "rolled-back"
	artifacts: readonly StageArtifactResult[]
	structure: { id: string; title: string; language: string } | null
	warnings: readonly string[]
}
export interface RunOutlineOptions {
	structure?: string
	premise?: string
	language?: Language
	injection?: EditorInjection
	signal?: AbortSignal
}
interface OutlineParagraph {
	readonly id: string
	readonly summary: string
	readonly characters: readonly string[]
	readonly goal: string
	readonly conflict_role: string
	readonly arc_direction: string
}
interface ParsedOutline {
	readonly paragraphs: readonly OutlineParagraph[]
	readonly storyLines: readonly StoryLine[]
	readonly templateRefs: readonly TemplateRef[]
}
const STORY_LINE_KINDS: readonly StoryLineKind[] = ["bright", "dark", "subplot", "red-herring"]
const STORY_LINE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i
const CONTEXT_EXCERPT_LIMIT = 500
const WST_PROMPT_KEY = "system.snowflake_page"
const INVALID: OutputErrorKey = "outline_invalid_output"
const REF_ERR = "outline_invalid_template_refs"

export async function runNovelOutline(
	ctx: ExtensionContext,
	options: RunOutlineOptions = {},
): Promise<OutlineRunResult> {
	const { novelRepo, lang, model } = resolveStageCtx(ctx, options.language, "delegate_to_outline")
	const premise = resolvePremise(novelRepo, lang, options.premise)
	assertBibleFinalized(novelRepo, lang)
	const lookup = loadOutlineStructure(ctx.cwd, lang, options.structure)
	if (!lookup.found)
		localizedError(lang, "outline_structure_not_found", `${lookup.reason}: ${lookup.detail}`)
	const { structure, references } = lookup
	const warnings: string[] = []
	const wst = lookupWstPrompt(ctx.cwd, WST_PROMPT_KEY, lang)
	const basePacket = {
		stage: "outline",
		language: lang,
		premise,
		structure: { id: structure.id, title: structure.title, content: structure.content },
		world: readOptionalExcerpt(join(novelRepo, "world", "world.md"), CONTEXT_EXCERPT_LIMIT),
		politics: readOptionalExcerpt(join(novelRepo, "world", "politics.md"), CONTEXT_EXCERPT_LIMIT),
		characters: readCharacters(novelRepo),
		wikiReferences: references,
	}
	let packet: Obj
	if (wst.found) {
		packet = { ...basePacket, wstPrompt: wst.content, wstPromptLanguage: wst.language }
	} else {
		const warning =
			lang === "zh"
				? `wst 提示词 ${WST_PROMPT_KEY} 不可用（原因：${wst.reason}）；继续使用本地阶段提示词。`
				: `wst prompt ${WST_PROMPT_KEY} unavailable (reason: ${wst.reason}); continuing with the local stage prompt.`
		warnings.push(warning)
		packet = { ...basePacket, wstPrompt: null, wstPromptWarning: warning }
	}
	const root = await completeStageYaml(ctx, model, {
		stage: "outline",
		lang,
		packet,
		requestLabel: "Outline request:",
		schemaName: "outline",
		invalidKey: INVALID,
		signal: options.signal,
	})
	const record = requireRecord(root.outline, 'missing "outline" object', lang, INVALID)
	const allowed = allowedRefKeys(references.candidates)
	const parsed: ParsedOutline = {
		paragraphs: validateParagraphs(record.paragraphs, lang),
		storyLines: validateStoryLines(record.story_lines, lang),
		templateRefs: validateRefs(record.template_refs, allowed, "outline", lang, REF_ERR),
	}
	const gated = await gateDrafts(buildDrafts(novelRepo, lang, structure, parsed), options.injection)
	return {
		novelRepo,
		language: lang,
		status: gated.rolledBack ? "rolled-back" : "approved",
		artifacts: gated.artifacts,
		structure: { id: structure.id, title: structure.title, language: structure.language },
		warnings,
	}
}

function resolvePremise(novelRepo: string, lang: Language, supplied: string | undefined): string {
	const premisePath = join(novelRepo, "story", "premise.md")
	const existing = readOptionalExcerpt(premisePath, Number.MAX_SAFE_INTEGER)
	if (existing.length > 0) return existing
	const trimmed = supplied?.trim() ?? ""
	if (trimmed.length === 0) localizedError(lang, "outline_missing_premise", premisePath)
	mkdirSync(join(novelRepo, "story"), { recursive: true })
	writeFileSync(premisePath, `${trimmed}\n`, "utf8")
	return trimmed
}

function assertBibleFinalized(novelRepo: string, lang: Language): void {
	const has = (file: string) => existsSync(join(novelRepo, file))
	const issues = [
		...["world/world.md", "world/politics.md"].filter((file) => !has(file)),
		...(readCharacterIds(novelRepo).length === 0 ? ["characters/*/profile.yaml"] : []),
		...["world/world.md.draft", "world/politics.md.draft"]
			.filter(has)
			.map((file) => `${file} (draft pending)`),
	]
	const charactersDir = join(novelRepo, "characters")
	if (existsSync(charactersDir)) {
		for (const entry of readdirSync(charactersDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue
			for (const file of ["profile.yaml.draft", "arc.yaml.draft"]) {
				if (existsSync(join(charactersDir, entry.name, file)))
					issues.push(`characters/${entry.name}/${file} (draft pending)`)
			}
		}
	}
	if (issues.length > 0) localizedError(lang, "outline_bible_not_finalized", issues.join(", "))
}

function readCharacters(novelRepo: string): Obj[] {
	const root = join(novelRepo, "characters")
	return readCharacterIds(novelRepo).map((id) => {
		const profile = readOptionalExcerpt(join(root, id, "profile.yaml"), CONTEXT_EXCERPT_LIMIT)
		const arc = readExcerpt(join(root, id, "arc.yaml"), CONTEXT_EXCERPT_LIMIT)
		return { id, profile, ...(arc !== null ? { arc } : {}) }
	})
}

function validateParagraphs(raw: unknown, lang: Language): OutlineParagraph[] {
	if (!Array.isArray(raw) || raw.length < 3 || raw.length > 5)
		localizedError(lang, INVALID, '"outline.paragraphs" must contain 3 to 5 entries')
	const seen = new Set<string>()
	return raw.map((value) => {
		const item = requireRecord(value, "paragraph entry must be an object", lang, INVALID)
		const id = requireNonEmptyString(item.id, "paragraphs[].id", lang, INVALID)
		if (seen.has(id)) localizedError(lang, INVALID, `duplicate paragraph id "${id}"`)
		seen.add(id)
		const path = (name: string) => `paragraphs.${id}.${name}`
		const entryCharacters = item.characters
		if (!Array.isArray(entryCharacters) || entryCharacters.length === 0)
			localizedError(lang, INVALID, `${path("characters")} must be a non-empty array`)
		const characters = entryCharacters.map((entry: unknown) => {
			if (typeof entry !== "string" || entry.trim().length === 0)
				localizedError(lang, INVALID, `${path("characters")} entries must be non-empty strings`)
			return entry
		})
		const str = (n: string, v: unknown) => requireNonEmptyString(v, path(n), lang, INVALID)
		return {
			id,
			summary: str("summary", item.summary),
			characters,
			goal: str("goal", item.goal),
			conflict_role: str("conflict_role", item.conflict_role),
			arc_direction: str("arc_direction", item.arc_direction),
		}
	})
}

function validateStoryLines(raw: unknown, lang: Language): StoryLine[] {
	if (!Array.isArray(raw) || raw.length === 0)
		localizedError(lang, INVALID, '"outline.story_lines" must be a non-empty array')
	const seen = new Set<string>()
	return raw.map((value) => {
		const item = requireRecord(value, "story line entry must be an object", lang, INVALID)
		const id = item.id
		if (typeof id !== "string" || !STORY_LINE_ID_RE.test(id))
			localizedError(lang, INVALID, "story line id must match /^[a-z0-9][a-z0-9_-]*$/i")
		if (seen.has(id)) localizedError(lang, INVALID, `duplicate story line id "${id}"`)
		seen.add(id)
		const kind = item.kind
		if (typeof kind !== "string" || !STORY_LINE_KINDS.includes(kind as StoryLineKind))
			localizedError(
				lang,
				INVALID,
				`story line "${id}" kind must be bright/dark/subplot/red-herring`,
			)
		const path = (name: string) => `story_lines.${id}.${name}`
		const str = (v: unknown, name: string) => requireNonEmptyString(v, path(name), lang, INVALID)
		const hiddenPath = path("hidden_information")
		return {
			id,
			kind: kind as StoryLineKind,
			objective: str(item.objective, "objective"),
			current_state: str(item.current_state, "current_state"),
			next_milestone: readNullableString(item.next_milestone, path("next_milestone"), lang),
			hidden_information: readNullableString(item.hidden_information, hiddenPath, lang),
			planned_reveal: readNullableInteger(item.planned_reveal, path("planned_reveal"), lang),
			active: readOptionalBoolean(item.active, path("active"), lang),
		}
	})
}

function readOptionalBoolean(value: unknown, field: string, lang: Language): boolean {
	if (value === undefined) return true
	if (typeof value !== "boolean") localizedError(lang, INVALID, `"${field}" must be a boolean`)
	return value
}

function readNullableString(value: unknown, field: string, lang: Language): string | null {
	if (value === undefined || value === null) return null
	if (typeof value !== "string")
		localizedError(lang, INVALID, `"${field}" must be a string or null`)
	return value
}

function readNullableInteger(value: unknown, field: string, lang: Language): number | null {
	if (value === undefined || value === null) return null
	if (typeof value !== "number" || !Number.isInteger(value))
		localizedError(lang, INVALID, `"${field}" must be an integer or null`)
	return value
}

function buildDrafts(
	novelRepo: string,
	lang: Language,
	structure: OutlineStructure,
	parsed: ParsedOutline,
) {
	const frontmatter = yaml.dump(
		{ template_refs: parsed.templateRefs },
		{ lineWidth: -1, noRefs: true },
	)
	const labels =
		lang === "zh"
			? {
					title: `# 大纲 —— ${structure.title}`,
					colon: "：",
					fields: ["摘要", "人物", "目标", "冲突作用", "弧线推进"],
				}
			: {
					title: `# Outline — ${structure.title}`,
					colon: ":",
					fields: ["Summary", "Characters", "Goal", "Conflict role", "Arc progress"],
				}
	const sections = parsed.paragraphs.map((p, index) => {
		const values = [p.summary, p.characters.join(", "), p.goal, p.conflict_role, p.arc_direction]
		const rows = values.map((value, i) => `- **${labels.fields[i]}${labels.colon}** ${value}`)
		return `## ${index + 1}. ${p.id}\n\n${rows.join("\n")}`
	})
	const outlineBody = [labels.title, "", sections.join("\n\n")].join("\n")
	return [
		{
			draftPath: join(novelRepo, "story", "outline.md.draft"),
			finalPath: join(novelRepo, "story", "outline.md"),
			content: `---\n${frontmatter}---\n\n${outlineBody}\n`,
		},
		{
			draftPath: join(novelRepo, "story", "story-lines.yaml.draft"),
			finalPath: join(novelRepo, "story", "story-lines.yaml"),
			content: yaml.dump(
				{ template_refs: parsed.templateRefs, lines: parsed.storyLines },
				{ lineWidth: -1, noRefs: true },
			),
		},
	]
}
