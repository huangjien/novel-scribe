/** Per-language prompt loader (ADR-0007 §6); falls back to English. */

import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { DEFAULT_LANGUAGE, type Language } from "./language.ts"

const PROMPTS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "prompts")

export const AGENT_NAMES = ["director", "planner", "writer", "critic", "continuity"] as const
export type AgentName = (typeof AGENT_NAMES)[number]

export const STAGE_NAMES = ["bible", "outline", "beats", "choices"] as const
export type StageName = (typeof STAGE_NAMES)[number]

function langDir(lang: Language): string {
	return lang === "zh" ? "zh" : ""
}
function loadPrompt(rel: readonly string[], notFound: string, lang: Language): string {
	const read = (dir: string): string | null => {
		const path = join(PROMPTS_ROOT, dir, ...rel)
		return existsSync(path) ? readFileSync(path, "utf8") : null
	}
	const primary = read(langDir(lang))
	if (primary !== null) return primary
	if (lang !== DEFAULT_LANGUAGE) {
		const fallback = read(langDir(DEFAULT_LANGUAGE))
		if (fallback !== null) return fallback
	}
	throw new Error(`${notFound} lang=${lang} (root=${PROMPTS_ROOT})`)
}
/** Load an agent prompt for the requested language (English fallback). */
export function loadAgentPrompt(agent: AgentName, lang: Language): string {
	return loadPrompt([`${agent}.md`], `i18n: agent prompt not found: agent=${agent}`, lang)
}
/** Load a stage prompt (prompts/<lang>/stages/<stage>.md) with English fallback. */
export function loadStagePrompt(stage: StageName, lang: Language): string {
	return loadPrompt(["stages", `${stage}.md`], `i18n: stage prompt not found: stage=${stage}`, lang)
}
/** Returns true if a localized prompt file exists for the given agent + lang. */
export function hasLocalizedPrompt(agent: AgentName, lang: Language): boolean {
	if (lang === DEFAULT_LANGUAGE) return true
	return existsSync(join(PROMPTS_ROOT, langDir(lang), `${agent}.md`))
}
