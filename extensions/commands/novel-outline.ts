import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import type { Language } from "../i18n/index.ts"
import { type OutlineRunResult, runNovelOutline } from "../stages/outline.ts"
import {
	artifactsToStepArtifacts,
	makeStepResult,
	readLangFlag,
	readOptionValue,
	reportArtifacts,
	reportRollback,
	reportWarnings,
	runStageCommand,
	tokenizeArgs,
} from "./common.ts"

export interface OutlineArgs {
	structure?: string
	premise?: string
	language?: Language
}

export function parseOutlineArgs(args: string): OutlineArgs {
	const tokens = tokenizeArgs(args)
	const result: OutlineArgs = {}
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i] ?? ""
		const structure = readOptionValue(tokens, i, "--structure")
		if (structure) {
			if (structure.value.length > 0) result.structure = structure.value
			i += structure.consumed
			continue
		}
		const premise = readOptionValue(tokens, i, "--premise")
		if (premise) {
			result.premise = premise.value
			i += premise.consumed
			continue
		}
		if (token === "--premise" && tokens[i + 1] !== undefined) {
			result.premise = tokens[i + 1]
			i++
		}
	}
	const language = readLangFlag(tokens)
	if (language) result.language = language
	return result
}

export async function handleNovelOutline(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { structure?: string; premise?: string; language?: Language } = {},
): Promise<void> {
	await runStageCommand(
		ctx,
		{ language: options.language },
		(lang) =>
			runNovelOutline(ctx, {
				structure: options.structure,
				premise: options.premise,
				language: lang,
				injection,
			}),
		(result, lang) => notifyRunResult(ctx, result, lang),
		{
			step: "outline",
			build: (result, _lang, repoPath) =>
				makeStepResult({
					step: "outline",
					repoPath,
					status: result.status === "approved" ? "ok" : "waiting_for_author",
					summary: result.structure
						? `Outline ${result.status}: ${result.structure.title}`
						: `Outline ${result.status}`,
					artifacts: artifactsToStepArtifacts(result.artifacts),
					sections: [
						{
							heading: "Structure",
							body: result.structure
								? `${result.structure.id} — ${result.structure.title} (${result.structure.language})`
								: "(none)",
						},
					],
					warnings: result.warnings,
					nextActions: ["novel beats", "novel status rebuild"],
				}),
		},
	)
}

function notifyRunResult(
	ctx: ExtensionCommandContext,
	result: OutlineRunResult,
	lang: Language,
): void {
	if (result.structure) {
		ctx.ui.notify(
			lang === "zh"
				? `已选结构：${result.structure.id} — ${result.structure.title}（${result.structure.language}）`
				: `Structure selected: ${result.structure.id} — ${result.structure.title} (${result.structure.language})`,
			"info",
		)
	}
	reportArtifacts(ctx, lang, { en: "Outline", zh: "大纲" }, result.artifacts)
	reportWarnings(ctx, result.warnings)
	if (result.status === "rolled-back") reportRollback(ctx, lang, "outline")
}
