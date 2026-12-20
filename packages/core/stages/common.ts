import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, localizedError } from "../i18n/index.ts"
import { loadStagePrompt, type StageName } from "../i18n/prompts.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import type { WikiCandidate } from "../wiki/schema.ts"
import { type DraftArtifact, gateArtifact, type StageArtifactResult } from "./artifacts.ts"
import { parseTemplateRefs } from "./template-refs.ts"

type StageKey = "bible" | "outline" | "beats" | "choices"
type Key = OutputErrorKey
type Allowed = ReadonlySet<string>
type GateResult = { artifacts: StageArtifactResult[]; rolledBack: boolean }
type PremiseKey = "bible_missing_premise" | "choices_missing_premise"
export type Obj = Record<string, unknown>
export type OutputErrorKey = `${StageKey}_invalid_output`
export type RefErrorKey = `${StageKey}_invalid_template_refs`
export type StageRefs = {
	readonly novelRepo: string
	readonly lang: Language
	readonly allowed: Allowed
}
export const truncate = (text: string, limit: number): string =>
	text.length > limit ? text.slice(0, limit) : text
export function requireRecord(v: unknown, msg: string, lang: Language, key: Key): Obj {
	if (typeof v !== "object" || v === null || Array.isArray(v)) localizedError(lang, key, msg)
	return v as Obj
}
export const readExcerpt = (path: string, limit: number): string | null =>
	!existsSync(path) ? null : truncate(readFileSync(path, "utf8").trim(), limit)
export const readOptionalExcerpt = (path: string, limit: number) => readExcerpt(path, limit) ?? ""
export function readCharacterIds(novelRepo: string): string[] {
	const root = join(novelRepo, "characters")
	if (!existsSync(root)) return []
	return readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "profile.yaml")))
		.map((entry) => entry.name)
		.sort()
}
export function buildBibleSummary(novelRepo: string, limit: number): string {
	const parts = ["world/world.md", "world/politics.md"].map((file) =>
		readOptionalExcerpt(join(novelRepo, file), Number.MAX_SAFE_INTEGER),
	)
	const ids = readCharacterIds(novelRepo)
	if (ids.length > 0) parts.push(`characters: ${ids.join(", ")}`)
	return truncate(parts.filter((part) => part.length > 0).join("\n"), limit)
}
export function requirePremise(novelRepo: string, lang: Language, errorKey: PremiseKey): string {
	const premisePath = join(novelRepo, "story", "premise.md")
	const text = readOptionalExcerpt(premisePath, Number.MAX_SAFE_INTEGER)
	if (text.length === 0) localizedError(lang, errorKey, premisePath)
	return text
}
export const allowedRefKeys = (candidates: readonly Pick<WikiCandidate, "table" | "id">[]) =>
	new Set(candidates.map((candidate) => `${candidate.table}\u0000${candidate.id}`))
export function validateRefs(v: unknown, a: Allowed, s: string, l: Language, k: RefErrorKey) {
	const refs = parseTemplateRefs(v, a)
	if (!refs) localizedError(l, k, s)
	return refs
}
export function requireNonEmptyString(v: unknown, f: string, lang: Language, key: Key): string {
	if (typeof v !== "string" || v.trim().length === 0) {
		localizedError(lang, key, `"${f}" must be a non-empty string`)
	}
	return v
}
export function requireStringArray(
	v: unknown,
	f: string,
	l: Language,
	key: Key,
	opt: boolean,
): string[] {
	if (!Array.isArray(v) || (!opt && v.length === 0)) {
		localizedError(l, key, `"${f}" must be ${opt ? "an array" : "a non-empty array"}`)
	}
	return v.map((item) => {
		if (typeof item !== "string" || item.trim().length === 0) {
			localizedError(l, key, `"${f}" entries must be non-empty strings`)
		}
		return item
	})
}
export interface StageRequest {
	readonly stage: StageName
	readonly lang: Language
	readonly packet: Obj
	readonly requestLabel: string
	readonly schemaName: string
	readonly invalidKey: Key
	readonly signal?: AbortSignal
}
export type StageComplete = (
	systemPrompt: string,
	userMessage: string,
	signal?: AbortSignal,
) => Promise<string>
export async function completeStageYaml(complete: StageComplete, req: StageRequest) {
	const { lang, invalidKey, stage, schemaName, packet, requestLabel, signal } = req
	const closing =
		lang === "zh"
			? `只输出一个 \`\`\`yaml 围栏块，内含 \`${schemaName}\` 的 Output Schema 结构；不要任何其他文字。`
			: `Return ONLY one \`\`\`yaml fenced block containing the \`${schemaName}\` structure per the Output Schema. No other text.`
	const userMessage = `Working language: ${lang}\n\n${requestLabel}\n\n\`\`\`json\n${JSON.stringify(packet, null, 2)}\n\`\`\`\n\n${closing}`
	const text = await complete(loadStagePrompt(stage, lang), userMessage, signal)
	const yamlBody = extractYamlBlock(text)
	if (!yamlBody) localizedError(lang, invalidKey, "missing ```yaml fenced block")
	let parsed: unknown
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		localizedError(lang, invalidKey, `YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		localizedError(lang, invalidKey, "output must be a YAML object")
	}
	return parsed as Obj
}
export async function gateDrafts(
	drafts: readonly DraftArtifact[],
	injection: EditorInjection | undefined,
): Promise<GateResult> {
	const artifacts: StageArtifactResult[] = []
	for (const draft of drafts) {
		const gated = await gateArtifact(draft, injection)
		artifacts.push(gated.result)
		if (gated.wasRolledBack) return { artifacts, rolledBack: true }
	}
	return { artifacts, rolledBack: false }
}
