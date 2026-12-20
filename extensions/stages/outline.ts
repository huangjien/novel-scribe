import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import {
	type OutlineRunResult,
	type RunOutlineOptions,
	runNovelOutline as runCore,
} from "../../packages/core/stages/outline.ts"
import { piStageRuntime } from "./common.ts"

export * from "../../packages/core/stages/outline.ts"

export async function runNovelOutline(
	ctx: ExtensionContext,
	options: RunOutlineOptions = {},
): Promise<OutlineRunResult> {
	return runCore(piStageRuntime(ctx, options.language, "delegate_to_outline"), options)
}
