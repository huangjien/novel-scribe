/**
 * Choices stage runner (`/novel choices`). Per design §4.4 /
 * ADR-0014.
 *
 * Requires `story/premise.md` before any LLM call. For each stage
 * (tropes from `writing_patterns`, plot from `story_lines`) it loads
 * deterministic corpus candidates, requests 2-3 concrete schemes with
 * why/risks, validates Q44 `template_refs`, normalizes the YAML draft,
 * and gates `story/choices/<stage>.yaml` through the editor approval
 * gate. An empty candidate set skips the LLM call and writes an empty
 * `status: refined` artifact with a localized warning.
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
import type { WikiCandidate, WikiResult } from "../wiki/schema.ts"
import { type DraftArtifact, gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { type ChoiceStage, loadChoicesReferences } from "./choices-corpus.ts"
import { parseTemplateRefs } from "./template-refs.ts"

const STAGE_ORDER: readonly ChoiceStage[] = ["tropes", "plot"]
const MAX_OUTLINE_CHARS = 800
const MAX_STORY_LINES_CHARS = 600
const MAX_BIBLE_SUMMARY_CHARS = 500
const CHOICE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i
const EN_REFINING_COMMENT =
	"# status: refining — keep one chosen proposal (move from alternatives if needed), delete the rest, then save."
const ZH_REFINING_COMMENT =
	"# 状态：refining —— 保留一个 chosen 方案（必要时从 alternatives 移入），删除其余方案后保存。"

export interface ChoicesRunResult {
	novelRepo: string
	language: Language
	status: "approved" | "rolled-back"
	artifacts: readonly StageArtifactResult[]
	warnings: readonly string[]
}

export interface RunChoicesOptions {
	stages?: readonly ChoiceStage[]
	genre?: readonly string[]
	tags?: readonly string[]
	language?: Language
	injection?: EditorInjection
	signal?: AbortSignal
}

interface ChoiceProposal {
	readonly proposal: string
	readonly why_fits: string
	readonly risks: string
}

interface ChoiceEntry {
	readonly id: string
	readonly title: string
	readonly template_ref: TemplateRef
	readonly chosen: ChoiceProposal
	readonly alternatives: readonly ChoiceProposal[]
	readonly rationale: string
}

interface ContextExcerpts {
	readonly outline: string
	readonly storyLines: string
	readonly bibleSummary: string
}

export async function runNovelChoices(
	ctx: ExtensionContext,
	options: RunChoicesOptions = {},
): Promise<ChoicesRunResult> {
	const novelRepo = resolveNovelRepo(ctx.cwd).path
	const lang = options.language ?? resolveLanguage(ctx, { cwd: ctx.cwd })
	const stages = resolveStages(options.stages)
	const premise = readPremise(novelRepo, lang)
	if (!ctx.model) {
		localizedError(DEFAULT_LANGUAGE, "editor_no_model", "delegate_to_choices")
	}
	const model = ctx.model
	const excerpts = loadContextExcerpts(novelRepo)
	const systemPrompt = loadStagePrompt("choices", lang)
	const artifacts: StageArtifactResult[] = []
	const warnings: string[] = []

	for (const stage of stages) {
		const references = loadChoicesReferences(ctx.cwd, stage, lang, {
			genre: options.genre,
			tags: options.tags,
		})
		if (!references) {
			localizedError(lang, "choices_no_corpus", stage)
		}
		let draft: DraftArtifact
		if (references.candidates.length === 0) {
			draft = buildEmptyDraft(novelRepo, stage)
			warnings.push(
				lang === "zh"
					? `${stage} 没有候选；已写入空的 ${stage}.yaml`
					: `no candidates for ${stage}; wrote an empty ${stage}.yaml`,
			)
		} else {
			const packet = buildPacket({
				stage,
				lang,
				premise,
				excerpts,
				filters: { genre: options.genre ?? [], tags: options.tags ?? [] },
				references,
			})
			const text = await requestChoicesOutput(
				ctx,
				model,
				lang,
				systemPrompt,
				packet,
				options.signal,
			)
			const parsed = parseChoicesOutput(text, lang, references.candidates)
			draft = buildDraft(novelRepo, stage, lang, parsed)
		}
		const gated = await gateArtifact(draft, options.injection)
		artifacts.push(gated.result)
		if (gated.wasRolledBack) {
			return { novelRepo, language: lang, status: "rolled-back", artifacts, warnings }
		}
	}
	return { novelRepo, language: lang, status: "approved", artifacts, warnings }
}

function resolveStages(raw: readonly ChoiceStage[] | undefined): readonly ChoiceStage[] {
	if (!raw || raw.length === 0) return STAGE_ORDER
	const chosen = new Set(raw)
	const filtered = STAGE_ORDER.filter((stage) => chosen.has(stage))
	return filtered.length > 0 ? filtered : STAGE_ORDER
}

function readPremise(novelRepo: string, lang: Language): string {
	const premisePath = join(novelRepo, "story", "premise.md")
	if (!existsSync(premisePath)) {
		localizedError(lang, "choices_missing_premise", premisePath)
	}
	const text = readFileSync(premisePath, "utf8").trim()
	if (text.length === 0) {
		localizedError(lang, "choices_missing_premise", premisePath)
	}
	return text
}

function loadContextExcerpts(novelRepo: string): ContextExcerpts {
	return {
		outline: readOptionalExcerpt(join(novelRepo, "story", "outline.md"), MAX_OUTLINE_CHARS),
		storyLines: readOptionalExcerpt(
			join(novelRepo, "story", "story-lines.yaml"),
			MAX_STORY_LINES_CHARS,
		),
		bibleSummary: buildBibleSummary(novelRepo),
	}
}

function readOptionalExcerpt(path: string, limit: number): string {
	if (!existsSync(path)) return ""
	return truncate(readFileSync(path, "utf8").trim(), limit)
}

function buildBibleSummary(novelRepo: string): string {
	const parts: string[] = []
	const world = readOptionalExcerpt(join(novelRepo, "world", "world.md"), Number.MAX_SAFE_INTEGER)
	const politics = readOptionalExcerpt(
		join(novelRepo, "world", "politics.md"),
		Number.MAX_SAFE_INTEGER,
	)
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
	readonly stage: ChoiceStage
	readonly lang: Language
	readonly premise: string
	readonly excerpts: ContextExcerpts
	readonly filters: { readonly genre: readonly string[]; readonly tags: readonly string[] }
	readonly references: WikiResult
}): Record<string, unknown> {
	const { stage, lang, premise, excerpts, filters, references } = input
	return {
		stage,
		language: lang,
		premise,
		outline: excerpts.outline,
		storyLines: excerpts.storyLines,
		bibleSummary: excerpts.bibleSummary,
		filters: { genre: filters.genre, tags: filters.tags },
		wikiReferences: references,
	}
}

async function requestChoicesOutput(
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
			? "只输出一个 ```yaml 围栏块，内含 `choices` 的 Output Schema 结构；不要任何其他文字。"
			: "Return ONLY one ```yaml fenced block containing the `choices` structure per the Output Schema. No other text."
	return [
		`Working language: ${lang}`,
		"",
		"Choices request:",
		"",
		"```json",
		JSON.stringify(packet, null, 2),
		"```",
		"",
		closing,
	].join("\n")
}

function parseChoicesOutput(
	text: string,
	lang: Language,
	candidates: readonly WikiCandidate[],
): readonly ChoiceEntry[] {
	const yamlBody = extractYamlBlock(text)
	if (!yamlBody) {
		localizedError(lang, "choices_invalid_output", "missing ```yaml fenced block")
	}
	let parsed: unknown = null
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		localizedError(lang, "choices_invalid_output", `YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		localizedError(lang, "choices_invalid_output", "output must be a YAML object")
	}
	const root = parsed as Record<string, unknown>
	const rawChoices = root.choices
	if (!Array.isArray(rawChoices) || rawChoices.length === 0) {
		localizedError(lang, "choices_invalid_output", '"choices" must be a non-empty array')
	}
	const allowed = new Set(candidates.map((candidate) => `${candidate.table}\u0000${candidate.id}`))
	const seen = new Set<string>()
	const entries: ChoiceEntry[] = []
	for (const value of rawChoices) {
		entries.push(parseChoiceEntry(value, lang, allowed, seen))
	}
	return entries
}

function parseChoiceEntry(
	value: unknown,
	lang: Language,
	allowed: ReadonlySet<string>,
	seen: Set<string>,
): ChoiceEntry {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		localizedError(lang, "choices_invalid_output", "choice entry must be an object")
	}
	const item = value as Record<string, unknown>
	const id = requireNonEmptyString(item.id, "choices[].id", lang)
	if (!CHOICE_ID_RE.test(id)) {
		localizedError(
			lang,
			"choices_invalid_output",
			`choice id "${id}" must match /^[a-z0-9][a-z0-9_-]*$/i`,
		)
	}
	if (seen.has(id)) {
		localizedError(lang, "choices_invalid_output", `duplicate choice id "${id}"`)
	}
	seen.add(id)
	const title = requireNonEmptyString(item.title, `choices.${id}.title`, lang)
	const templateRefs = parseTemplateRefs([item.template_ref], allowed)
	const templateRef = templateRefs?.[0]
	if (!templateRef) {
		localizedError(lang, "choices_invalid_template_refs", "choices")
	}
	const chosen = parseProposal(item.chosen, `choices.${id}.chosen`, lang)
	const rawAlternatives = item.alternatives
	if (!Array.isArray(rawAlternatives) || rawAlternatives.length < 1 || rawAlternatives.length > 2) {
		localizedError(
			lang,
			"choices_invalid_output",
			`"choices.${id}.alternatives" must contain 1 to 2 entries`,
		)
	}
	const alternatives = rawAlternatives.map((alternative, index) =>
		parseProposal(alternative, `choices.${id}.alternatives[${index}]`, lang),
	)
	const rationale = requireNonEmptyString(item.rationale, `choices.${id}.rationale`, lang)
	return { id, title, template_ref: templateRef, chosen, alternatives, rationale }
}

function parseProposal(value: unknown, field: string, lang: Language): ChoiceProposal {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		localizedError(lang, "choices_invalid_output", `"${field}" must be an object`)
	}
	const item = value as Record<string, unknown>
	return {
		proposal: requireNonEmptyString(item.proposal, `${field}.proposal`, lang),
		why_fits: requireNonEmptyString(item.why_fits, `${field}.why_fits`, lang),
		risks: requireNonEmptyString(item.risks, `${field}.risks`, lang),
	}
}

function requireNonEmptyString(value: unknown, field: string, lang: Language): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		localizedError(lang, "choices_invalid_output", `"${field}" must be a non-empty string`)
	}
	return value
}

function collectTemplateRefs(choices: readonly ChoiceEntry[]): TemplateRef[] {
	const seen = new Set<string>()
	const refs: TemplateRef[] = []
	for (const choice of choices) {
		const ref = choice.template_ref
		const key = `${ref.table}\u0000${ref.id}`
		if (seen.has(key)) continue
		seen.add(key)
		refs.push(ref)
	}
	return refs
}

function buildDraft(
	novelRepo: string,
	stage: ChoiceStage,
	lang: Language,
	choices: readonly ChoiceEntry[],
): DraftArtifact {
	const templateRefs = collectTemplateRefs(choices)
	const normalized = choices.map((choice) => ({
		id: choice.id,
		title: choice.title,
		template_ref: choice.template_ref,
		chosen: choice.chosen,
		alternatives: choice.alternatives,
		rationale: choice.rationale,
	}))
	const body = yaml.dump(
		{ status: "refining", template_refs: templateRefs, choices: normalized },
		{ lineWidth: -1, noRefs: true },
	)
	const comment = lang === "zh" ? ZH_REFINING_COMMENT : EN_REFINING_COMMENT
	return {
		draftPath: join(novelRepo, "story", "choices", `${stage}.yaml.draft`),
		finalPath: join(novelRepo, "story", "choices", `${stage}.yaml`),
		content: `${comment}\n${body}`,
	}
}

function buildEmptyDraft(novelRepo: string, stage: ChoiceStage): DraftArtifact {
	const body = yaml.dump(
		{ status: "refined", template_refs: [], choices: [] },
		{ lineWidth: -1, noRefs: true },
	)
	return {
		draftPath: join(novelRepo, "story", "choices", `${stage}.yaml.draft`),
		finalPath: join(novelRepo, "story", "choices", `${stage}.yaml`),
		content: body,
	}
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? text.slice(0, limit) : text
}
