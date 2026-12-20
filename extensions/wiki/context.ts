import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import type { InjectWikiOptions, WikiInjection } from "../../packages/core/wiki/context.ts"
import { injectWikiReferencesCore } from "../../packages/core/wiki/inject.ts"
import { searchWiki } from "./index.ts"

export type { InjectWikiOptions, WikiInjection } from "../../packages/core/wiki/context.ts"
export {
	CRITIC_TABLES,
	criticWikiQuery,
	PLANNER_TABLES,
	plannerWikiQuery,
	WRITER_TABLES,
	writerWikiQuery,
} from "../../packages/core/wiki/context.ts"
export type { TemplateRefCheck } from "../../packages/core/wiki/template-refs.ts"
export {
	extractTemplateRefs,
	validateTemplateRefs,
} from "../../packages/core/wiki/template-refs.ts"

export async function injectWikiReferences(
	ctx: ExtensionContext,
	query: string,
	options: InjectWikiOptions = {},
): Promise<WikiInjection> {
	return injectWikiReferencesCore(ctx.cwd, query, options, (trimmed, searchOptions) =>
		searchWiki(ctx, trimmed, searchOptions),
	)
}
