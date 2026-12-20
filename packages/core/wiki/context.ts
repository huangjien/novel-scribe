import type { Language } from "../i18n/index.ts"
import type { WikiResult, WikiTable } from "./schema.ts"
import { extractTemplateRefs } from "./template-refs.ts"

type Plan = Record<string, unknown>
export const WRITER_TABLES: readonly WikiTable[] = ["scene_templates", "character_templates"]
export const PLANNER_TABLES: readonly WikiTable[] = ["scene_templates", "story_lines"]
export const CRITIC_TABLES: readonly WikiTable[] = ["writing_patterns", "scene_templates"]
const MAX_QUERY_LENGTH = 300

function squash(parts: readonly unknown[]): string {
	return parts
		.filter((part): part is string => typeof part === "string" && part.trim().length > 0)
		.map((part) => part.trim())
		.join(" ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_QUERY_LENGTH)
}

export function writerWikiQuery({ plan, pov }: { plan: Plan; pov: string | null }): string {
	return squash([plan.objective, plan.conflict, plan.emotional_turn, pov && `POV ${pov}`])
}

export function plannerWikiQuery(input: {
	readonly activeStoryLines: readonly string[]
	readonly characterProfiles: Readonly<Record<string, string>>
	readonly existingPlan: Plan | null
}): string {
	const characters = Object.keys(input.characterProfiles).slice(0, 6).join(", ")
	return squash([
		input.existingPlan?.objective,
		input.activeStoryLines.join(", "),
		characters ? `characters: ${characters}` : "",
	])
}

export function criticWikiQuery({ plan, pov }: { plan: Plan | null; pov: string | null }): string {
	const refText = extractTemplateRefs(plan ?? {})
		.map((ref) => `${ref.table} ${ref.id} ${ref.how_used}`)
		.join("; ")
	return squash([refText, plan?.objective, plan?.conflict, pov && `POV ${pov}`])
}

export interface InjectWikiOptions {
	readonly tables?: readonly WikiTable[]
	readonly topN?: number
	readonly language?: Language
	readonly rerank?: boolean
}

export type WikiInjection = {
	readonly wikiReferences: WikiResult | null
	readonly wikiWarning: string | null
}
