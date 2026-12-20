import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import type { Language } from "../i18n/index.ts"
import { type BibleRunResult, type BibleStageName, runNovelBible } from "../stages/bible.ts"
import {
	artifactsToStepArtifacts,
	makeStepResult,
	readLangFlag,
	reportArtifacts,
	reportRollback,
	runStageCommand,
	tokenizeArgs,
} from "./common.ts"

const STAGE_ORDER: readonly BibleStageName[] = ["world", "politics", "characters"]

export interface BibleArgs {
	readonly stages: readonly BibleStageName[]
	readonly language?: Language
}

export function parseBibleArgs(args: string): BibleArgs {
	const tokens = tokenizeArgs(args)
	const chosen = new Set<BibleStageName>()
	for (const token of tokens) {
		if (token === "--world" || token === "--politics" || token === "--characters") {
			chosen.add(token.slice(2) as BibleStageName)
		}
	}
	const stages = chosen.size > 0 ? STAGE_ORDER.filter((stage) => chosen.has(stage)) : STAGE_ORDER
	const language = readLangFlag(tokens)
	return language ? { stages, language } : { stages }
}

export async function handleNovelBible(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { stages?: readonly BibleStageName[]; language?: Language } = {},
): Promise<void> {
	await runStageCommand(
		ctx,
		{ language: options.language },
		(lang) => runNovelBible(ctx, { stages: options.stages, language: lang, injection }),
		(result, lang) => notifyRunResult(ctx, result, lang),
		{
			step: "bible",
			build: (result, _lang, repoPath) => {
				const artifacts = [
					...result.stages.flatMap((outcome) => outcome.artifacts),
					...(result.worldTruth ? [result.worldTruth] : []),
				]
				const rolledBack = result.stages.filter((outcome) => outcome.status === "rolled-back")
				return makeStepResult({
					step: "bible",
					repoPath,
					status: rolledBack.length > 0 ? "waiting_for_author" : "ok",
					summary: `Bible completed: ${result.stages.length} stage(s)`,
					artifacts: artifactsToStepArtifacts(artifacts),
					sections: result.stages.map((outcome) => ({
						heading: `bible: ${outcome.stage}`,
						body: `${outcome.status}\n${outcome.artifacts.map((item) => `${item.outcome}: ${item.artifact}`).join("\n")}`,
					})),
					warnings: rolledBack.map((outcome) => `${outcome.stage} rolled back`),
					nextActions: ["novel outline", "novel status rebuild"],
				})
			},
		},
	)
}

function notifyRunResult(
	ctx: ExtensionCommandContext,
	result: BibleRunResult,
	lang: Language,
): void {
	for (const outcome of result.stages) {
		reportArtifacts(
			ctx,
			lang,
			{ en: `Bible ${outcome.stage}`, zh: `圣经阶段 ${outcome.stage}` },
			outcome.artifacts,
		)
		if (outcome.status === "rolled-back") reportRollback(ctx, lang, "bible")
	}
	if (!result.worldTruth) return
	const rolledBack = result.worldTruth.outcome === "rolled-back"
	ctx.ui.notify(
		lang === "zh"
			? `世界真相：${result.worldTruth.outcome} — ${result.worldTruth.artifact}`
			: `World truth: ${result.worldTruth.outcome} — ${result.worldTruth.artifact}`,
		rolledBack ? "warning" : "info",
	)
}
