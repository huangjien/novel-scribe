import type { Language } from "../i18n/index.ts"
import { resolveLanguage } from "../i18n/resolve.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import type { StageComplete } from "./common.ts"

export interface StageRuntime {
	readonly cwd: string
	readonly language?: Language
	readonly complete: StageComplete
}
export interface ResolvedStageRuntime {
	readonly novelRepo: string
	readonly lang: Language
	readonly complete: StageComplete
}
export function resolveStageRuntime(
	runtime: StageRuntime,
	language?: Language,
): ResolvedStageRuntime {
	return {
		novelRepo: resolveNovelRepo(runtime.cwd).path,
		lang: language ?? runtime.language ?? resolveLanguage({ cwd: runtime.cwd }),
		complete: runtime.complete,
	}
}
