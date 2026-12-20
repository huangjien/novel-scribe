/** Story-bible stage runner (`/novel bible`). Per design §4.0–§4.1 / ADR-0014. */

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, localizedError } from "../i18n/index.ts"
import type { WikiResult } from "../wiki/schema.ts"
import { parseFrontmatter } from "../workflow/status.ts"
import { gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { loadBibleReferences } from "./bible-corpus.ts"
import {
	allowedRefKeys,
	completeStageYaml,
	gateDrafts,
	type Obj,
	type OutputErrorKey,
	readOptionalExcerpt,
	requireNonEmptyString,
	requirePremise,
	requireRecord,
	requireStringArray,
	resolveStageCtx,
	type StageRefs,
	validateRefs,
} from "./common.ts"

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
const CHARACTER_ROLES = new Set("protagonist antagonist supporting narrator other".split(" "))
const CHARACTER_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i
const CONTEXT_EXCERPT_LIMIT = 500
const INVALID: OutputErrorKey = "bible_invalid_output"
const REF_ERR = "bible_invalid_template_refs"

export async function runNovelBible(
	ctx: ExtensionContext,
	options: RunBibleOptions = {},
): Promise<BibleRunResult> {
	const { novelRepo, lang, model } = resolveStageCtx(ctx, options.language, "delegate_to_bible")
	const requested = options.stages && options.stages.length > 0 ? new Set(options.stages) : null
	const stages = requested ? STAGE_ORDER.filter((stage) => requested.has(stage)) : [...STAGE_ORDER]
	const premise = requirePremise(novelRepo, lang, "bible_missing_premise")
	const stageOutcomes: BibleStageOutcome[] = []

	for (const stage of stages) {
		const corpus = loadBibleReferences(ctx.cwd, stage)
		if (!corpus) localizedError(lang, "bible_no_corpus", stage)
		const root = await completeStageYaml(ctx, model, {
			stage: "bible",
			lang,
			packet: buildBiblePacket(stage, lang, premise, corpus, novelRepo),
			requestLabel: "Bible stage request:",
			schemaName: stage,
			invalidKey: INVALID,
			signal: options.signal,
		})
		const refs = { novelRepo, lang, allowed: allowedRefKeys(corpus.candidates) }
		const drafts =
			stage === "characters"
				? buildCharacterDrafts(root, refs)
				: [buildWorldDraft(stage, root, refs)]
		const gated = await gateDrafts(drafts, options.injection)
		const status = gated.rolledBack ? "rolled-back" : "approved"
		stageOutcomes.push({ stage, status, artifacts: gated.artifacts })
		if (gated.rolledBack)
			return { novelRepo, language: lang, stages: stageOutcomes, worldTruth: null }
	}
	const worldTruth = await maybeGenerateWorldTruth(novelRepo, stages, options.injection)
	return { novelRepo, language: lang, stages: stageOutcomes, worldTruth }
}

function buildBiblePacket(
	stage: BibleStageName,
	lang: Language,
	premise: string,
	corpus: WikiResult,
	novelRepo: string,
): Obj {
	const packet: Obj = { stage, language: lang, premise, wikiReferences: corpus }
	if (stage === "characters") {
		const worldDir = join(novelRepo, "world")
		packet.world = readOptionalExcerpt(join(worldDir, "world.md"), CONTEXT_EXCERPT_LIMIT)
		packet.politics = readOptionalExcerpt(join(worldDir, "politics.md"), CONTEXT_EXCERPT_LIMIT)
	}
	return packet
}

function buildWorldDraft(stage: "world" | "politics", root: Obj, refs: StageRefs) {
	const { novelRepo, lang, allowed } = refs
	const record = requireRecord(root[stage], `missing "${stage}" object`, lang, INVALID)
	const markdown = requireNonEmptyString(record.markdown, `${stage}.markdown`, lang, INVALID)
	const truths = requireStringArray(record.truths, `${stage}.truths`, lang, INVALID, false)
	const refValues = validateRefs(record.template_refs, allowed, stage, lang, REF_ERR)
	const frontmatter = yaml.dump(
		{ template_refs: refValues, truths },
		{ lineWidth: -1, noRefs: true },
	)
	const filename = `${stage}.md`
	return {
		draftPath: join(novelRepo, "world", `${filename}.draft`),
		finalPath: join(novelRepo, "world", filename),
		content: `---\n${frontmatter}---\n\n${markdown.endsWith("\n") ? markdown : `${markdown}\n`}`,
	}
}

function buildCharacterDrafts(root: Obj, refs: StageRefs) {
	const raw = root.characters
	if (!Array.isArray(raw) || raw.length === 0)
		localizedError(refs.lang, INVALID, '"characters" must be a non-empty array')
	return raw.flatMap((character) => buildCharacterDraft(character, refs))
}

function buildCharacterDraft(rawCharacter: unknown, refs: StageRefs) {
	const { novelRepo, lang, allowed } = refs
	const obj = (value: unknown, message: string) => requireRecord(value, message, lang, INVALID)
	const character = obj(rawCharacter, "character entry must be an object")
	const id = character.id
	if (typeof id !== "string" || !CHARACTER_ID_RE.test(id))
		localizedError(lang, INVALID, "character id must match /^[a-z0-9][a-z0-9_-]*$/i")
	const profile = obj(character.profile, `character "${id}" profile must be an object`)
	requireNonEmptyString(profile.name, `characters.${id}.profile.name`, lang, INVALID)
	if (typeof profile.role !== "string" || !CHARACTER_ROLES.has(profile.role))
		localizedError(
			lang,
			INVALID,
			`character "${id}" role must be protagonist/antagonist/supporting/narrator/other`,
		)
	const arc = obj(character.arc, `character "${id}" arc must be an object`)
	const templateRefs = validateRefs(character.template_refs, allowed, "characters", lang, REF_ERR)
	const base = join(novelRepo, "characters", id)
	const arcField = (name: string, value: unknown) =>
		requireNonEmptyString(value, `characters.${id}.arc.${name}`, lang, INVALID)
	return [
		{
			draftPath: join(base, "profile.yaml.draft"),
			finalPath: join(base, "profile.yaml"),
			content: yaml.dump(
				{
					...profile,
					id,
					aliases: Array.isArray(profile.aliases) ? profile.aliases : [],
					pronouns: typeof profile.pronouns === "string" ? profile.pronouns : null,
					template_refs: templateRefs,
				},
				{ lineWidth: -1, noRefs: true },
			),
		},
		{
			draftPath: join(base, "arc.yaml.draft"),
			finalPath: join(base, "arc.yaml"),
			content: yaml.dump(
				{
					character_id: id,
					stage: arcField("stage", arc.stage),
					current: arcField("current", arc.current),
					start: arcField("start", arc.start),
					beats: requireStringArray(arc.beats, `characters.${id}.arc.beats`, lang, INVALID, false),
					end: arcField("end", arc.end),
					template_refs: templateRefs,
				},
				{ lineWidth: -1, noRefs: true },
			),
		},
	]
}

async function maybeGenerateWorldTruth(
	novelRepo: string,
	stages: readonly BibleStageName[],
	injection: EditorInjection | undefined,
): Promise<BibleArtifactResult | null> {
	if (!stages.some((stage) => stage === "world" || stage === "politics")) return null
	const paths = ["world.md", "politics.md"].map((file) => join(novelRepo, "world", file))
	if (!paths.every((path) => existsSync(path))) return null
	const rawTruths = paths.flatMap((path) => {
		const raw = parseFrontmatter(readFileSync(path, "utf8")).frontmatter.truths
		return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : []
	})
	const truths = [...new Set(rawTruths)]
	const gated = await gateArtifact(
		{
			draftPath: join(novelRepo, "state", "world-truth.yaml.draft"),
			finalPath: join(novelRepo, "state", "world-truth.yaml"),
			content: yaml.dump({ truths }, { lineWidth: -1, noRefs: true }),
		},
		injection,
	)
	return gated.result
}
