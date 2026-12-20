/**
 * Outline stage runner (`/novel outline`). Per design §4.2 / ADR-0014.
 *
 * Requires a finalized story bible and `story/premise.md` before any
 * LLM call. Selects one deterministic `story_lines` structure from the
 * wst corpus, loads `system.snowflake_page` at runtime (soft fallback
 * to the local stage prompt with a warning), then validates and gates
 * `story/outline.md` and `story/story-lines.yaml` through the editor
 * approval gate.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { DEFAULT_LANGUAGE, type Language, localizedError, resolveLanguage } from "../i18n/index.ts"
import { loadStagePrompt } from "../i18n/prompts.ts"
import type { StoryLine, StoryLineKind, TemplateRef } from "../novel/schemas.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { type LookupWstPromptResult, lookupWstPrompt } from "../wiki/prompt.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { type DraftArtifact, gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { loadOutlineStructure, type OutlineStructure } from "./outline-corpus.ts"
import { parseTemplateRefs } from "./template-refs.ts"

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

export async function runNovelOutline(
	ctx: ExtensionContext,
	options: RunOutlineOptions = {},
): Promise<OutlineRunResult> {
	const novelRepo = resolveNovelRepo(ctx.cwd).path
	const lang = options.language ?? resolveLanguage(ctx, { cwd: ctx.cwd })
	const premise = resolvePremise(novelRepo, lang, options.premise)
	assertBibleFinalized(novelRepo, lang)
	if (!ctx.model) {
		localizedError(DEFAULT_LANGUAGE, "editor_no_model", "delegate_to_outline")
	}
	const model = ctx.model
	const lookup = loadOutlineStructure(ctx.cwd, lang, options.structure)
	if (!lookup.found) {
		localizedError(lang, "outline_structure_not_found", `${lookup.reason}: ${lookup.detail}`)
	}
	const { structure, references } = lookup
	const warnings: string[] = []
	const wst = lookupWstPrompt(ctx.cwd, WST_PROMPT_KEY, lang)
	const packet = buildPacket({
		lang,
		premise,
		structure,
		references,
		novelRepo,
		wst,
		warnings,
	})
	const systemPrompt = loadStagePrompt("outline", lang)
	const userMessage = buildUserMessage(lang, packet)
	const completion = await ctx.modelRegistry.complete(
		model,
		{
			systemPrompt,
			messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
		},
		{ signal: options.signal },
	)
	const text = completion.content
		.filter((block: { type: string }) => block.type === "text")
		.map((block: { type: string; text?: string }) => block.text ?? "")
		.join("")
	const allowed = new Set(references.candidates.map((c) => `${c.table}\u0000${c.id}`))
	const parsed = parseOutlineOutput(text, lang, allowed)
	const drafts = buildDrafts(novelRepo, lang, structure, parsed)
	const artifacts: StageArtifactResult[] = []
	let rolledBack = false
	for (const draft of drafts) {
		const gated = await gateArtifact(draft, options.injection)
		artifacts.push(gated.result)
		if (gated.wasRolledBack) {
			rolledBack = true
			break
		}
	}
	const structureSummary = {
		id: structure.id,
		title: structure.title,
		language: structure.language,
	}
	return {
		novelRepo,
		language: lang,
		status: rolledBack ? "rolled-back" : "approved",
		artifacts,
		structure: structureSummary,
		warnings,
	}
}

function resolvePremise(novelRepo: string, lang: Language, supplied: string | undefined): string {
	const premisePath = join(novelRepo, "story", "premise.md")
	let existing = ""
	if (existsSync(premisePath)) {
		existing = readFileSync(premisePath, "utf8").trim()
	}
	if (existing.length > 0) return existing
	const trimmed = supplied?.trim() ?? ""
	if (trimmed.length === 0) {
		localizedError(lang, "outline_missing_premise", premisePath)
	}
	mkdirSync(join(novelRepo, "story"), { recursive: true })
	writeFileSync(premisePath, `${trimmed}\n`, "utf8")
	return trimmed
}

function assertBibleFinalized(novelRepo: string, lang: Language): void {
	const issues: string[] = []
	const worldDir = join(novelRepo, "world")
	if (!existsSync(join(worldDir, "world.md"))) issues.push("world/world.md")
	if (!existsSync(join(worldDir, "politics.md"))) issues.push("world/politics.md")
	const charactersDir = join(novelRepo, "characters")
	const characterIds = existsSync(charactersDir)
		? readdirSync(charactersDir, { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name)
				.sort()
		: []
	const hasProfile = characterIds.some((id) => existsSync(join(charactersDir, id, "profile.yaml")))
	if (!hasProfile) issues.push("characters/*/profile.yaml")
	if (existsSync(join(worldDir, "world.md.draft"))) {
		issues.push("world/world.md.draft (draft pending)")
	}
	if (existsSync(join(worldDir, "politics.md.draft"))) {
		issues.push("world/politics.md.draft (draft pending)")
	}
	for (const id of characterIds) {
		if (existsSync(join(charactersDir, id, "profile.yaml.draft"))) {
			issues.push(`characters/${id}/profile.yaml.draft (draft pending)`)
		}
		if (existsSync(join(charactersDir, id, "arc.yaml.draft"))) {
			issues.push(`characters/${id}/arc.yaml.draft (draft pending)`)
		}
	}
	if (issues.length > 0) {
		localizedError(lang, "outline_bible_not_finalized", issues.join(", "))
	}
}

function readExcerpt(path: string, limit: number): string | null {
	if (!existsSync(path)) return null
	const text = readFileSync(path, "utf8").trim()
	return text.length > limit ? text.slice(0, limit) : text
}

function readCharacters(novelRepo: string): Record<string, unknown>[] {
	const root = join(novelRepo, "characters")
	if (!existsSync(root)) return []
	const ids = readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
	const out: Record<string, unknown>[] = []
	for (const id of ids) {
		const profile = readExcerpt(join(root, id, "profile.yaml"), CONTEXT_EXCERPT_LIMIT)
		if (profile === null) continue
		const entry: Record<string, unknown> = { id, profile }
		const arc = readExcerpt(join(root, id, "arc.yaml"), CONTEXT_EXCERPT_LIMIT)
		if (arc !== null) entry.arc = arc
		out.push(entry)
	}
	return out
}

function buildPacket(input: {
	readonly lang: Language
	readonly premise: string
	readonly structure: OutlineStructure
	readonly references: WikiResult
	readonly novelRepo: string
	readonly wst: LookupWstPromptResult
	readonly warnings: string[]
}): Record<string, unknown> {
	const { lang, premise, structure, references, novelRepo, wst, warnings } = input
	const packet: Record<string, unknown> = {
		stage: "outline",
		language: lang,
		premise,
		structure: {
			id: structure.id,
			title: structure.title,
			content: structure.content,
		},
		world: readExcerpt(join(novelRepo, "world", "world.md"), CONTEXT_EXCERPT_LIMIT) ?? "",
		politics: readExcerpt(join(novelRepo, "world", "politics.md"), CONTEXT_EXCERPT_LIMIT) ?? "",
		characters: readCharacters(novelRepo),
		wikiReferences: references,
		wstPrompt: null,
	}
	if (wst.found) {
		packet.wstPrompt = wst.content
		packet.wstPromptLanguage = wst.language
	} else {
		const warning =
			lang === "zh"
				? `wst 提示词 ${WST_PROMPT_KEY} 不可用（原因：${wst.reason}）；继续使用本地阶段提示词。`
				: `wst prompt ${WST_PROMPT_KEY} unavailable (reason: ${wst.reason}); continuing with the local stage prompt.`
		packet.wstPromptWarning = warning
		warnings.push(warning)
	}
	return packet
}

function buildUserMessage(lang: Language, packet: Record<string, unknown>): string {
	const closing =
		lang === "zh"
			? "只输出一个 ```yaml 围栏块，内含 `outline` 的 Output Schema 结构；不要任何其他文字。"
			: "Return ONLY one ```yaml fenced block containing the `outline` structure per the Output Schema. No other text."
	return [
		`Working language: ${lang}`,
		"",
		"Outline request:",
		"",
		"```json",
		JSON.stringify(packet, null, 2),
		"```",
		"",
		closing,
	].join("\n")
}

function parseOutlineOutput(
	text: string,
	lang: Language,
	allowed: ReadonlySet<string>,
): ParsedOutline {
	const yamlBody = extractYamlBlock(text)
	if (!yamlBody) {
		localizedError(lang, "outline_invalid_output", "missing ```yaml fenced block")
	}
	let parsed: unknown = null
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		localizedError(lang, "outline_invalid_output", `YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		localizedError(lang, "outline_invalid_output", "output must be a YAML object")
	}
	const outline = (parsed as Record<string, unknown>).outline
	if (typeof outline !== "object" || outline === null || Array.isArray(outline)) {
		localizedError(lang, "outline_invalid_output", 'missing "outline" object')
	}
	const outlineRecord = outline as Record<string, unknown>
	const paragraphs = validateParagraphs(outlineRecord.paragraphs, lang)
	const storyLines = validateStoryLines(outlineRecord.story_lines, lang)
	const templateRefs = parseTemplateRefs(outlineRecord.template_refs, allowed)
	if (!templateRefs) {
		localizedError(lang, "outline_invalid_template_refs", "outline")
	}
	return { paragraphs, storyLines, templateRefs }
}

function requireNonEmpty(value: unknown, field: string, lang: Language): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		localizedError(lang, "outline_invalid_output", `"${field}" must be a non-empty string`)
	}
	return value
}

function validateParagraphs(raw: unknown, lang: Language): OutlineParagraph[] {
	if (!Array.isArray(raw) || raw.length < 3 || raw.length > 5) {
		localizedError(
			lang,
			"outline_invalid_output",
			'"outline.paragraphs" must contain 3 to 5 entries',
		)
	}
	const seen = new Set<string>()
	const out: OutlineParagraph[] = []
	for (const value of raw) {
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			localizedError(lang, "outline_invalid_output", "paragraph entry must be an object")
		}
		const item = value as Record<string, unknown>
		const id = requireNonEmpty(item.id, "paragraphs[].id", lang)
		if (seen.has(id)) {
			localizedError(lang, "outline_invalid_output", `duplicate paragraph id "${id}"`)
		}
		seen.add(id)
		const summary = requireNonEmpty(item.summary, `paragraphs.${id}.summary`, lang)
		const goal = requireNonEmpty(item.goal, `paragraphs.${id}.goal`, lang)
		const conflictRole = requireNonEmpty(item.conflict_role, `paragraphs.${id}.conflict_role`, lang)
		const arcDirection = requireNonEmpty(item.arc_direction, `paragraphs.${id}.arc_direction`, lang)
		const characters = validateParagraphCharacters(item.characters, id, lang)
		out.push({
			id,
			summary,
			characters,
			goal,
			conflict_role: conflictRole,
			arc_direction: arcDirection,
		})
	}
	return out
}

function validateParagraphCharacters(raw: unknown, id: string, lang: Language): string[] {
	if (!Array.isArray(raw) || raw.length === 0) {
		localizedError(
			lang,
			"outline_invalid_output",
			`paragraphs.${id}.characters must be a non-empty array`,
		)
	}
	const characters: string[] = []
	for (const item of raw) {
		if (typeof item !== "string" || item.trim().length === 0) {
			localizedError(
				lang,
				"outline_invalid_output",
				`paragraphs.${id}.characters entries must be non-empty strings`,
			)
		}
		characters.push(item)
	}
	return characters
}

function validateStoryLines(raw: unknown, lang: Language): StoryLine[] {
	if (!Array.isArray(raw) || raw.length === 0) {
		localizedError(
			lang,
			"outline_invalid_output",
			'"outline.story_lines" must be a non-empty array',
		)
	}
	const seen = new Set<string>()
	const out: StoryLine[] = []
	for (const value of raw) {
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			localizedError(lang, "outline_invalid_output", "story line entry must be an object")
		}
		const item = value as Record<string, unknown>
		const id = item.id
		if (typeof id !== "string" || !STORY_LINE_ID_RE.test(id)) {
			localizedError(
				lang,
				"outline_invalid_output",
				"story line id must match /^[a-z0-9][a-z0-9_-]*$/i",
			)
		}
		if (seen.has(id)) {
			localizedError(lang, "outline_invalid_output", `duplicate story line id "${id}"`)
		}
		seen.add(id)
		const kind = item.kind
		if (typeof kind !== "string" || !STORY_LINE_KINDS.includes(kind as StoryLineKind)) {
			localizedError(
				lang,
				"outline_invalid_output",
				`story line "${id}" kind must be bright/dark/subplot/red-herring`,
			)
		}
		const objective = requireNonEmpty(item.objective, `story_lines.${id}.objective`, lang)
		const currentState = requireNonEmpty(
			item.current_state,
			`story_lines.${id}.current_state`,
			lang,
		)
		const active = readOptionalBoolean(item.active, true, `story_lines.${id}.active`, lang)
		const nextMilestone = readNullableString(
			item.next_milestone,
			`story_lines.${id}.next_milestone`,
			lang,
		)
		const hiddenInformation = readNullableString(
			item.hidden_information,
			`story_lines.${id}.hidden_information`,
			lang,
		)
		const plannedReveal = readNullableInteger(
			item.planned_reveal,
			`story_lines.${id}.planned_reveal`,
			lang,
		)
		out.push({
			id,
			kind: kind as StoryLineKind,
			objective,
			current_state: currentState,
			next_milestone: nextMilestone,
			hidden_information: hiddenInformation,
			planned_reveal: plannedReveal,
			active,
		})
	}
	return out
}

function readOptionalBoolean(
	value: unknown,
	fallback: boolean,
	field: string,
	lang: Language,
): boolean {
	if (value === undefined) return fallback
	if (typeof value !== "boolean") {
		localizedError(lang, "outline_invalid_output", `"${field}" must be a boolean`)
	}
	return value
}

function readNullableString(value: unknown, field: string, lang: Language): string | null {
	if (value === undefined || value === null) return null
	if (typeof value !== "string") {
		localizedError(lang, "outline_invalid_output", `"${field}" must be a string or null`)
	}
	return value
}

function readNullableInteger(value: unknown, field: string, lang: Language): number | null {
	if (value === undefined || value === null) return null
	if (typeof value !== "number" || !Number.isInteger(value)) {
		localizedError(lang, "outline_invalid_output", `"${field}" must be an integer or null`)
	}
	return value
}

function buildDrafts(
	novelRepo: string,
	lang: Language,
	structure: OutlineStructure,
	parsed: ParsedOutline,
): DraftArtifact[] {
	const frontmatter = yaml.dump(
		{ template_refs: parsed.templateRefs },
		{ lineWidth: -1, noRefs: true },
	)
	const labels =
		lang === "zh"
			? {
					title: `# 大纲 —— ${structure.title}`,
					colon: "：",
					summary: "摘要",
					characters: "人物",
					goal: "目标",
					conflictRole: "冲突作用",
					arcProgress: "弧线推进",
				}
			: {
					title: `# Outline — ${structure.title}`,
					colon: ":",
					summary: "Summary",
					characters: "Characters",
					goal: "Goal",
					conflictRole: "Conflict role",
					arcProgress: "Arc progress",
				}
	const sections = parsed.paragraphs.map((paragraph, index) =>
		[
			`## ${index + 1}. ${paragraph.id}`,
			"",
			`- **${labels.summary}${labels.colon}** ${paragraph.summary}`,
			`- **${labels.characters}${labels.colon}** ${paragraph.characters.join(", ")}`,
			`- **${labels.goal}${labels.colon}** ${paragraph.goal}`,
			`- **${labels.conflictRole}${labels.colon}** ${paragraph.conflict_role}`,
			`- **${labels.arcProgress}${labels.colon}** ${paragraph.arc_direction}`,
		].join("\n"),
	)
	const outlineBody = [labels.title, "", sections.join("\n\n")].join("\n")
	const outlineContent = `---\n${frontmatter}---\n\n${outlineBody}\n`
	const storyLinesContent = yaml.dump(
		{ template_refs: parsed.templateRefs, lines: parsed.storyLines },
		{ lineWidth: -1, noRefs: true },
	)
	return [
		{
			draftPath: join(novelRepo, "story", "outline.md.draft"),
			finalPath: join(novelRepo, "story", "outline.md"),
			content: outlineContent,
		},
		{
			draftPath: join(novelRepo, "story", "story-lines.yaml.draft"),
			finalPath: join(novelRepo, "story", "story-lines.yaml"),
			content: storyLinesContent,
		},
	]
}
