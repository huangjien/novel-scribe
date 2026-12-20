import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import type { Language } from "../i18n/index.ts"
import { type ChoicesRunResult, runNovelChoices } from "../stages/choices.ts"
import type { ChoiceStage } from "../stages/choices-corpus.ts"
import {
	artifactsToStepArtifacts,
	makeStepResult,
	readLangFlag,
	readOptionValue,
	reportArtifacts,
	reportRollback,
	reportWarnings,
	runStageCommand,
	splitList,
	tokenizeArgs,
} from "./common.ts"

const STAGE_ORDER: readonly ChoiceStage[] = ["tropes", "plot"]

export interface ChoicesArgs {
	stages?: readonly ChoiceStage[]
	genre?: readonly string[]
	tags?: readonly string[]
	language?: Language
}

export function parseChoicesArgs(args: string): ChoicesArgs {
	const tokens = tokenizeArgs(args)
	const chosen = new Set<ChoiceStage>()
	const genre: string[] = []
	const tags: string[] = []
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i] ?? ""
		if (token === "--tropes" || token === "--plot") {
			chosen.add(token === "--plot" ? "plot" : "tropes")
			continue
		}
		i += consumeListFlag(tokens, i, genre, tags)
	}
	const result: ChoicesArgs = {
		stages: chosen.size > 0 ? STAGE_ORDER.filter((stage) => chosen.has(stage)) : STAGE_ORDER,
	}
	if (genre.length > 0) result.genre = genre
	if (tags.length > 0) result.tags = tags
	const language = readLangFlag(tokens)
	if (language) result.language = language
	return result
}

function consumeListFlag(
	tokens: readonly string[],
	index: number,
	genre: string[],
	tags: string[],
): number {
	const token = tokens[index] ?? ""
	const flags: readonly [string, string[]][] = [
		["--genre", genre],
		["--tags", tags],
	]
	for (const [flag, target] of flags) {
		const option = readOptionValue(tokens, index, flag)
		if (!option) continue
		target.push(...splitList(option.value))
		return token.includes("=") ? 0 : 1
	}
	return 0
}

export async function handleNovelChoices(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: {
		stages?: readonly ChoiceStage[]
		genre?: readonly string[]
		tags?: readonly string[]
		language?: Language
	} = {},
): Promise<void> {
	await runStageCommand(
		ctx,
		{ language: options.language },
		(lang) =>
			runNovelChoices(ctx, {
				stages: options.stages,
				genre: options.genre,
				tags: options.tags,
				language: lang,
				injection,
			}),
		(result, lang) => notifyRunResult(ctx, result, lang),
		{
			step: "choices",
			build: (result, _lang, repoPath) =>
				makeStepResult({
					step: "choices",
					repoPath,
					status: result.status === "approved" ? "ok" : "waiting_for_author",
					summary: `Choices ${result.status}: ${result.artifacts.length} artifact(s)`,
					artifacts: artifactsToStepArtifacts(result.artifacts),
					sections: [],
					warnings: result.warnings,
					nextActions: ["novel outline", "novel status rebuild"],
				}),
		},
	)
}

function notifyRunResult(
	ctx: ExtensionCommandContext,
	result: ChoicesRunResult,
	lang: Language,
): void {
	reportArtifacts(ctx, lang, { en: "Choices", zh: "选择" }, result.artifacts)
	reportWarnings(ctx, result.warnings)
	if (result.status === "rolled-back") reportRollback(ctx, lang, "choices")
}
