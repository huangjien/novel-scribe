/** Choices stage runner (`/novel choices`). Per design §4.4 / ADR-0014. */

import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, localizedError } from "../i18n/index.ts"
import type { TemplateRef } from "../novel/schemas.ts"
import type { StageArtifactResult } from "./artifacts.ts"
import { type ChoiceStage, loadChoicesReferences } from "./choices-corpus.ts"
import {
	allowedRefKeys,
	buildBibleSummary,
	completeStageYaml,
	gateDrafts,
	type OutputErrorKey,
	readOptionalExcerpt,
	requireNonEmptyString,
	requirePremise,
	requireRecord,
	resolveStageCtx,
	validateRefs,
} from "./common.ts"

type ChoiceProposal = { proposal: string; why_fits: string; risks: string }
type ChoiceCtx = { lang: Language; allowed: ReadonlySet<string>; seen: Set<string> }
interface ChoiceEntry {
	readonly id: string
	readonly title: string
	readonly template_ref: TemplateRef
	readonly chosen: ChoiceProposal
	readonly alternatives: readonly ChoiceProposal[]
	readonly rationale: string
}
const STAGE_ORDER: readonly ChoiceStage[] = ["tropes", "plot"]
const MAX_OUTLINE_CHARS = 800
const MAX_STORY_LINES_CHARS = 600
const MAX_BIBLE_SUMMARY_CHARS = 500
const CHOICE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i
const INVALID: OutputErrorKey = "choices_invalid_output"
const REF_ERR = "choices_invalid_template_refs"
const REFINING_COMMENT: Record<Language, string> = {
	en: "# status: refining — keep one chosen proposal (move from alternatives if needed), delete the rest, then save.",
	zh: "# 状态：refining —— 保留一个 chosen 方案（必要时从 alternatives 移入），删除其余方案后保存。",
}
const EMPTY_WARNING: Record<Language, (stage: string) => string> = {
	en: (stage) => `no candidates for ${stage}; wrote an empty ${stage}.yaml`,
	zh: (stage) => `${stage} 没有候选；已写入空的 ${stage}.yaml`,
}
function resolveFilters(options: RunChoicesOptions) {
	return { genre: options.genre ?? [], tags: options.tags ?? [] }
}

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

export async function runNovelChoices(
	ctx: ExtensionContext,
	options: RunChoicesOptions = {},
): Promise<ChoicesRunResult> {
	const { novelRepo, lang, model } = resolveStageCtx(ctx, options.language, "delegate_to_choices")
	const requested = options.stages ?? []
	const filtered = STAGE_ORDER.filter((stage) => requested.includes(stage))
	const stages = filtered.length > 0 ? filtered : STAGE_ORDER
	const premise = requirePremise(novelRepo, lang, "choices_missing_premise")
	const filters = resolveFilters(options)
	const excerpts = {
		outline: readOptionalExcerpt(join(novelRepo, "story", "outline.md"), MAX_OUTLINE_CHARS),
		storyLines: readOptionalExcerpt(
			join(novelRepo, "story", "story-lines.yaml"),
			MAX_STORY_LINES_CHARS,
		),
		bibleSummary: buildBibleSummary(novelRepo, MAX_BIBLE_SUMMARY_CHARS),
	}
	const artifacts: StageArtifactResult[] = []
	const warnings: string[] = []

	for (const stage of stages) {
		const references = loadChoicesReferences(ctx.cwd, stage, lang, {
			genre: options.genre,
			tags: options.tags,
		})
		if (!references) localizedError(lang, "choices_no_corpus", stage)
		const { candidates } = references
		let choices: readonly ChoiceEntry[] = []
		if (candidates.length === 0) {
			warnings.push(EMPTY_WARNING[lang](stage))
		} else {
			const root = await completeStageYaml(ctx, model, {
				stage: "choices",
				lang,
				packet: {
					stage,
					language: lang,
					premise,
					outline: excerpts.outline,
					storyLines: excerpts.storyLines,
					bibleSummary: excerpts.bibleSummary,
					filters,
					wikiReferences: references,
				},
				requestLabel: "Choices request:",
				schemaName: "choices",
				invalidKey: INVALID,
				signal: options.signal,
			})
			const rawChoices = root.choices
			if (!Array.isArray(rawChoices) || rawChoices.length === 0)
				localizedError(lang, INVALID, '"choices" must be a non-empty array')
			const entryCtx: ChoiceCtx = { lang, allowed: allowedRefKeys(candidates), seen: new Set() }
			choices = rawChoices.map((value) => parseChoiceEntry(value, entryCtx))
		}
		const gated = await gateDrafts([buildDraft(novelRepo, stage, lang, choices)], options.injection)
		artifacts.push(...gated.artifacts)
		if (gated.rolledBack)
			return { novelRepo, language: lang, status: "rolled-back", artifacts, warnings }
	}
	return { novelRepo, language: lang, status: "approved", artifacts, warnings }
}

function parseChoiceEntry(value: unknown, ctx: ChoiceCtx): ChoiceEntry {
	const { lang, allowed, seen } = ctx
	const item = requireRecord(value, "choice entry must be an object", lang, INVALID)
	const id = requireNonEmptyString(item.id, "choices[].id", lang, INVALID)
	if (!CHOICE_ID_RE.test(id))
		localizedError(lang, INVALID, `choice id "${id}" must match /^[a-z0-9][a-z0-9_-]*$/i`)
	if (seen.has(id)) localizedError(lang, INVALID, `duplicate choice id "${id}"`)
	seen.add(id)
	const [templateRef] = validateRefs([item.template_ref], allowed, "choices", lang, REF_ERR)
	if (!templateRef) localizedError(lang, REF_ERR, "choices")
	const rawAlternatives = item.alternatives
	if (!Array.isArray(rawAlternatives) || rawAlternatives.length < 1 || rawAlternatives.length > 2)
		localizedError(lang, INVALID, `"choices.${id}.alternatives" must contain 1 to 2 entries`)
	const path = (name: string) => `choices.${id}.${name}`
	return {
		id,
		title: requireNonEmptyString(item.title, path("title"), lang, INVALID),
		template_ref: templateRef,
		chosen: parseProposal(item.chosen, path("chosen"), lang),
		alternatives: rawAlternatives.map((alt, i) =>
			parseProposal(alt, path(`alternatives[${i}]`), lang),
		),
		rationale: requireNonEmptyString(item.rationale, path("rationale"), lang, INVALID),
	}
}

function buildDraft(
	novelRepo: string,
	stage: ChoiceStage,
	lang: Language,
	choices: readonly ChoiceEntry[],
) {
	const empty = choices.length === 0
	const seen = new Set<string>()
	const templateRefs = choices
		.map((choice) => choice.template_ref)
		.filter((ref) => {
			const key = `${ref.table}\u0000${ref.id}`
			if (seen.has(key)) return false
			seen.add(key)
			return true
		})
	const body = yaml.dump(
		{ status: empty ? "refined" : "refining", template_refs: templateRefs, choices },
		{ lineWidth: -1, noRefs: true },
	)
	return {
		draftPath: join(novelRepo, "story", "choices", `${stage}.yaml.draft`),
		finalPath: join(novelRepo, "story", "choices", `${stage}.yaml`),
		content: empty ? body : `${REFINING_COMMENT[lang] ?? REFINING_COMMENT.en}\n${body}`,
	}
}

function parseProposal(value: unknown, field: string, lang: Language): ChoiceProposal {
	const item = requireRecord(value, `"${field}" must be an object`, lang, INVALID)
	const path = (name: string) => `${field}.${name}`
	return {
		proposal: requireNonEmptyString(item.proposal, path("proposal"), lang, INVALID),
		why_fits: requireNonEmptyString(item.why_fits, path("why_fits"), lang, INVALID),
		risks: requireNonEmptyString(item.risks, path("risks"), lang, INVALID),
	}
}
