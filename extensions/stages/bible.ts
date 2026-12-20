import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import type { BibleRunResult, RunBibleOptions } from "../../packages/core/stages/bible.ts"
import { runNovelBible as runCore } from "../../packages/core/stages/bible.ts"
import { piStageRuntime } from "./common.ts"

export * from "../../packages/core/stages/bible.ts"

export async function runNovelBible(
	ctx: ExtensionContext,
	options: RunBibleOptions = {},
): Promise<BibleRunResult> {
	const runtime = piStageRuntime(ctx, options.language, "delegate_to_bible")
	return runCore(runtime, options)
}
