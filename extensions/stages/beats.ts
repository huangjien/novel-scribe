import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import {
	type BeatsRunResult,
	type RunBeatsOptions,
	runNovelBeats as runCore,
} from "../../packages/core/stages/beats.ts"
import { piStageRuntime } from "./common.ts"

export * from "../../packages/core/stages/beats.ts"

export async function runNovelBeats(
	ctx: ExtensionContext,
	options: RunBeatsOptions = {},
): Promise<BeatsRunResult> {
	return runCore(piStageRuntime(ctx, options.language, "delegate_to_beats"), options)
}
