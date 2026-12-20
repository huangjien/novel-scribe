import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import {
	type ChoicesRunResult,
	type RunChoicesOptions,
	runNovelChoices as runCore,
} from "../../packages/core/stages/choices.ts"
import { piStageRuntime } from "./common.ts"

export * from "../../packages/core/stages/choices.ts"

export async function runNovelChoices(
	ctx: ExtensionContext,
	options: RunChoicesOptions = {},
): Promise<ChoicesRunResult> {
	return runCore(piStageRuntime(ctx, options.language, "delegate_to_choices"), options)
}
