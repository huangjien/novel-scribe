/**
 * Story-bible stage runner (`/novel bible`). Per design §4.0, §4.1 and
 * ADR-0014 (Q39–Q44).
 *
 * Runs up to three independent LLM stages — world, politics, characters —
 * each grounded in deterministic corpus candidates, validates Q44
 * `template_refs`, and passes every artifact through the Q8 editor gate
 * (`.md.draft` / `.yaml.draft` → save approves → promote; no save rolls
 * back and stops the run). After world + politics finalize, a combined
 * `state/world-truth.yaml.draft` is gated the same way.
 */

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { DEFAULT_LANGUAGE, type Language, localizedError, resolveLanguage } from "../i18n/index.ts"
import { loadStagePrompt } from "../i18n/prompts.ts"
import type { TemplateRef } from "../novel/schemas.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { parseFrontmatter } from "../workflow/status.ts"
import { type DraftArtifact, gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { loadBibleReferences } from "./bible-corpus.ts"
import { parseTemplateRefs } from "./template-refs.ts"

export type BibleStageName = "world" | "politics" | "characters"

export type BibleArtifactResult = StageArtifactResult

export interface BibleStageOutcome {
	stage: BibleStageName
	status: "approved" | "rolled-back"
	artifacts: readonly BibleArtifactResult[]
}

export interface BibleRunResult {
	novelRepo: string
	language: Language
	stages: readonly BibleStageOutcome[]
	worldTruth: BibleArtifactResult | null
}

export interface RunBibleOptions {
	stages?: readonly BibleStageName[]
	language?: Language
	injection?: EditorInjection
	signal?: AbortSignal
}

const STAGE_ORDER: readonly BibleStageName[] = ["world", "politics", "characters"]
const CHARACTER_ROLES: Readonly<Record<string, true>> = {
	protagonist: true,
	antagonist: true,
	supporting: true,
	narrator: true,
	other: true,
}
const CHARACTER_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i
const CONTEXT_EXCERPT_LIMIT = 500

export async function runNovelBible(
	ctx: ExtensionContext,
	options: RunBibleOptions = {},
): Promise<BibleRunResult> {
	const novelRepo = resolveNovelRepo(ctx.cwd).path
	const lang = options.language ?? resolveLanguage(ctx, { cwd: ctx.cwd })
	const requested = options.stages && options.stages.length > 0 ? options.stages : undefined
	const stages = requested
		? STAGE_ORDER.filter((stage) => requested.includes(stage))
		: [...STAGE_ORDER]

	const premise = readPremise(novelRepo, lang)
	if (!ctx.model) {
		localizedError(DEFAULT_LANGUAGE, "editor_no_model", "delegate_to_bible")
	}
	const model = ctx.model

	const stageOutcomes: BibleStageOutcome[] = []
	for (const stage of stages) {
		const corpus = loadBibleReferences(ctx.cwd, stage)
		if (!corpus) {
			localizedError(lang, "bible_no_corpus", stage)
		}
		const parsed = await requestStageOutput(
			ctx,
			model,
			stage,
			lang,
			premise,
			corpus,
			novelRepo,
			options.signal,
		)
		const drafts = buildStageDrafts(stage, parsed, corpus, novelRepo, lang)
		const results: BibleArtifactResult[] = []
		let rolledBack = false
		for (const draft of drafts) {
			const gated = await gateArtifact(draft, options.injection)
			results.push(gated.result)
			if (gated.wasRolledBack) {
				rolledBack = true
				break
			}
		}
		if (rolledBack) {
			stageOutcomes.push({ stage, status: "rolled-back", artifacts: results })
			return { novelRepo, language: lang, stages: stageOutcomes, worldTruth: null }
		}
		stageOutcomes.push({ stage, status: "approved", artifacts: results })
	}

	const worldTruth = await maybeGenerateWorldTruth(novelRepo, stages, options.injection)
	return { novelRepo, language: lang, stages: stageOutcomes, worldTruth }
}

function readPremise(novelRepo: string, lang: Language): string {
	const premisePath = join(novelRepo, "story", "premise.md")
	if (!existsSync(premisePath)) {
		localizedError(lang, "bible_missing_premise", premisePath)
	}
	const premise = readFileSync(premisePath, "utf8").trim()
	if (premise.length === 0) {
		localizedError(lang, "bible_missing_premise", premisePath)
	}
	return premise
}

async function requestStageOutput(
	ctx: ExtensionContext,
	model: NonNullable<ExtensionContext["model"]>,
	stage: BibleStageName,
	lang: Language,
	premise: string,
	corpus: WikiResult,
	novelRepo: string,
	signal: AbortSignal | undefined,
): Promise<Record<string, unknown>> {
	const packet: Record<string, unknown> = {
		stage,
		language: lang,
		premise,
		wikiReferences: corpus,
	}
	if (stage === "characters") {
		for (const key of ["world", "politics"] as const) {
			const path = join(novelRepo, "world", `${key}.md`)
			if (!existsSync(path)) continue
			const text = readFileSync(path, "utf8").trim()
			packet[key] =
				text.length > CONTEXT_EXCERPT_LIMIT ? text.slice(0, CONTEXT_EXCERPT_LIMIT) : text
		}
	}

	const systemPrompt = loadStagePrompt("bible", lang)
	const userMessage = buildUserMessage(stage, lang, packet)
	const result = await ctx.modelRegistry.complete(
		model,
		{
			systemPrompt,
			messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
		},
		{ signal },
	)
	const text = result.content
		.filter((block: { type: string }) => block.type === "text")
		.map((block: { type: string; text?: string }) => block.text ?? "")
		.join("")
	const yamlBody = extractYamlBlock(text)
	if (!yamlBody) {
		localizedError(lang, "bible_invalid_output", "missing ```yaml fenced block")
	}
	let parsed: unknown = null
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		localizedError(lang, "bible_invalid_output", `YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		localizedError(lang, "bible_invalid_output", "output must be a YAML object")
	}
	return parsed as Record<string, unknown>
}

function buildUserMessage(
	stage: BibleStageName,
	lang: Language,
	packet: Record<string, unknown>,
): string {
	const closing =
		lang === "zh"
			? `只输出一个 \`\`\`yaml 围栏块，内含 \`${stage}\` 的 Output Schema 结构；不要任何其他文字。`
			: `Return ONLY one \`\`\`yaml fenced block containing the \`${stage}\` structure per the Output Schema. No other text.`
	return [
		`Working language: ${lang}`,
		"",
		"Bible stage request:",
		"",
		"```json",
		JSON.stringify(packet, null, 2),
		"```",
		"",
		closing,
	].join("\n")
}

function buildStageDrafts(
	stage: BibleStageName,
	parsed: Record<string, unknown>,
	corpus: WikiResult,
	novelRepo: string,
	lang: Language,
): DraftArtifact[] {
	const allowed = new Set(corpus.candidates.map((c) => `${c.table}\u0000${c.id}`))
	if (stage === "characters") {
		return buildCharacterDrafts(parsed, allowed, novelRepo, lang)
	}
	return [buildWorldDraft(stage, parsed, allowed, novelRepo, lang)]
}

function buildWorldDraft(
	stage: "world" | "politics",
	root: Record<string, unknown>,
	allowed: ReadonlySet<string>,
	novelRepo: string,
	lang: Language,
): DraftArtifact {
	const node = root[stage]
	if (typeof node !== "object" || node === null || Array.isArray(node)) {
		localizedError(lang, "bible_invalid_output", `missing "${stage}" object`)
	}
	const record = node as Record<string, unknown>
	const markdown = requireNonEmptyString(record.markdown, `${stage}.markdown`, lang)
	const rawTruths = record.truths
	if (!Array.isArray(rawTruths) || rawTruths.length === 0) {
		localizedError(lang, "bible_invalid_output", `"${stage}.truths" must be a non-empty array`)
	}
	const truths: string[] = []
	for (const item of rawTruths) {
		if (typeof item !== "string" || item.trim().length === 0) {
			localizedError(
				lang,
				"bible_invalid_output",
				`"${stage}.truths" entries must be non-empty strings`,
			)
		}
		truths.push(item)
	}
	const templateRefs = validateTemplateRefs(record.template_refs, allowed, stage, lang)
	const frontmatter = yaml.dump(
		{ template_refs: templateRefs, truths },
		{ lineWidth: -1, noRefs: true },
	)
	const body = markdown.endsWith("\n") ? markdown : `${markdown}\n`
	const filename = `${stage}.md`
	return {
		draftPath: join(novelRepo, "world", `${filename}.draft`),
		finalPath: join(novelRepo, "world", filename),
		content: `---\n${frontmatter}---\n\n${body}`,
	}
}

function buildCharacterDrafts(
	root: Record<string, unknown>,
	allowed: ReadonlySet<string>,
	novelRepo: string,
	lang: Language,
): DraftArtifact[] {
	const rawCharacters = root.characters
	if (!Array.isArray(rawCharacters) || rawCharacters.length === 0) {
		localizedError(lang, "bible_invalid_output", '"characters" must be a non-empty array')
	}
	const drafts: DraftArtifact[] = []
	for (const rawCharacter of rawCharacters) {
		drafts.push(...buildCharacterDraft(rawCharacter, allowed, novelRepo, lang))
	}
	return drafts
}

function buildCharacterDraft(
	rawCharacter: unknown,
	allowed: ReadonlySet<string>,
	novelRepo: string,
	lang: Language,
): DraftArtifact[] {
	if (typeof rawCharacter !== "object" || rawCharacter === null || Array.isArray(rawCharacter)) {
		localizedError(lang, "bible_invalid_output", "character entry must be an object")
	}
	const character = rawCharacter as Record<string, unknown>
	const id = character.id
	if (typeof id !== "string" || !CHARACTER_ID_RE.test(id)) {
		localizedError(lang, "bible_invalid_output", "character id must match /^[a-z0-9][a-z0-9_-]*$/i")
	}
	const rawProfile = character.profile
	if (typeof rawProfile !== "object" || rawProfile === null || Array.isArray(rawProfile)) {
		localizedError(lang, "bible_invalid_output", `character "${id}" profile must be an object`)
	}
	const profile = rawProfile as Record<string, unknown>
	requireNonEmptyString(profile.name, `characters.${id}.profile.name`, lang)
	const role = profile.role
	if (typeof role !== "string" || CHARACTER_ROLES[role] !== true) {
		localizedError(
			lang,
			"bible_invalid_output",
			`character "${id}" role must be protagonist/antagonist/supporting/narrator/other`,
		)
	}
	const rawArc = character.arc
	if (typeof rawArc !== "object" || rawArc === null || Array.isArray(rawArc)) {
		localizedError(lang, "bible_invalid_output", `character "${id}" arc must be an object`)
	}
	const arc = rawArc as Record<string, unknown>
	const arcStage = requireNonEmptyString(arc.stage, `characters.${id}.arc.stage`, lang)
	const current = requireNonEmptyString(arc.current, `characters.${id}.arc.current`, lang)
	const start = requireNonEmptyString(arc.start, `characters.${id}.arc.start`, lang)
	const end = requireNonEmptyString(arc.end, `characters.${id}.arc.end`, lang)
	const beats = readBeats(arc.beats, id, lang)
	const templateRefs = validateTemplateRefs(character.template_refs, allowed, "characters", lang)
	const base = join(novelRepo, "characters", id)
	const profileContent = yaml.dump(
		{
			...profile,
			id,
			aliases: Array.isArray(profile.aliases) ? profile.aliases : [],
			pronouns: typeof profile.pronouns === "string" ? profile.pronouns : null,
			template_refs: templateRefs,
		},
		{ lineWidth: -1, noRefs: true },
	)
	const arcContent = yaml.dump(
		{ character_id: id, stage: arcStage, current, start, beats, end, template_refs: templateRefs },
		{ lineWidth: -1, noRefs: true },
	)
	return [
		{
			draftPath: join(base, "profile.yaml.draft"),
			finalPath: join(base, "profile.yaml"),
			content: profileContent,
		},
		{
			draftPath: join(base, "arc.yaml.draft"),
			finalPath: join(base, "arc.yaml"),
			content: arcContent,
		},
	]
}

function readBeats(rawBeats: unknown, id: string, lang: Language): string[] {
	if (!Array.isArray(rawBeats) || rawBeats.length === 0) {
		localizedError(
			lang,
			"bible_invalid_output",
			`character "${id}" arc.beats must be a non-empty array`,
		)
	}
	const beats: string[] = []
	for (const beat of rawBeats) {
		if (typeof beat !== "string" || beat.trim().length === 0) {
			localizedError(
				lang,
				"bible_invalid_output",
				`character "${id}" arc.beats entries must be non-empty strings`,
			)
		}
		beats.push(beat)
	}
	return beats
}

function validateTemplateRefs(
	raw: unknown,
	allowed: ReadonlySet<string>,
	stage: BibleStageName,
	lang: Language,
): TemplateRef[] {
	const refs = parseTemplateRefs(raw, allowed)
	if (!refs) localizedError(lang, "bible_invalid_template_refs", stage)
	return refs
}

async function maybeGenerateWorldTruth(
	novelRepo: string,
	stages: readonly BibleStageName[],
	injection: EditorInjection | undefined,
): Promise<BibleArtifactResult | null> {
	const involvesWorld = stages.some((stage) => stage === "world" || stage === "politics")
	if (!involvesWorld) return null
	const worldPath = join(novelRepo, "world", "world.md")
	const politicsPath = join(novelRepo, "world", "politics.md")
	if (!existsSync(worldPath) || !existsSync(politicsPath)) return null

	const truths: string[] = []
	const seen = new Set<string>()
	for (const filePath of [worldPath, politicsPath]) {
		const { frontmatter } = parseFrontmatter(readFileSync(filePath, "utf8"))
		const raw = frontmatter.truths
		if (!Array.isArray(raw)) continue
		for (const item of raw) {
			if (typeof item !== "string" || seen.has(item)) continue
			seen.add(item)
			truths.push(item)
		}
	}
	const content = yaml.dump({ truths }, { lineWidth: -1, noRefs: true })
	const gated = await gateArtifact(
		{
			draftPath: join(novelRepo, "state", "world-truth.yaml.draft"),
			finalPath: join(novelRepo, "state", "world-truth.yaml"),
			content,
		},
		injection,
	)
	return gated.result
}

function requireNonEmptyString(value: unknown, field: string, lang: Language): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		localizedError(lang, "bible_invalid_output", `"${field}" must be a non-empty string`)
	}
	return value
}
