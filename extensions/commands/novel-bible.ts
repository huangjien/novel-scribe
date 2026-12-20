/**
 * `/novel bible` command handler. Per design §4.1 / ADR-0014.
 *
 * Parses `--world` / `--politics` / `--characters` and `--lang=en|zh`,
 * runs the story-bible stages, and reports each gated artifact outcome.
 */

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type BibleRunResult, type BibleStageName, runNovelBible } from "../stages/bible.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

const STAGE_ORDER: readonly BibleStageName[] = ["world", "politics", "characters"]

export interface BibleArgs {
	readonly stages: readonly BibleStageName[]
	readonly language?: Language
}

export function parseBibleArgs(args: string): BibleArgs {
	const tokens = args
		.trim()
		.split(/\s+/)
		.filter((token) => token.length > 0)
	const chosen = new Set<BibleStageName>()
	let language: Language | undefined
	for (const token of tokens) {
		if (token === "--world" || token === "--politics" || token === "--characters") {
			chosen.add(token.slice(2) as BibleStageName)
		} else if (token.startsWith("--lang=")) {
			const value = token.slice("--lang=".length)
			if (value === "en" || value === "zh") language = value
		}
	}
	const stages = chosen.size > 0 ? STAGE_ORDER.filter((stage) => chosen.has(stage)) : STAGE_ORDER
	if (language) return { stages, language }
	return { stages }
}

export async function handleNovelBible(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { stages?: readonly BibleStageName[]; language?: Language } = {},
): Promise<void> {
	const lang = resolveLanguage(ctx, { flag: options.language, cwd: ctx.cwd })
	const novelRepo = resolveNovelRepo(ctx.cwd)
	ctx.ui.notify(
		lang === "zh"
			? `小说仓库：${novelRepo.path}（来源：${novelRepo.source}）`
			: `Novel repo: ${novelRepo.path} (source: ${novelRepo.source})`,
		"info",
	)

	try {
		const result = await runNovelBible(ctx, {
			stages: options.stages,
			language: lang,
			injection,
		})
		notifyRunResult(ctx, result, lang)
	} catch (err) {
		ctx.ui.notify((err as Error).message, "error")
	}
}

function notifyRunResult(
	ctx: ExtensionCommandContext,
	result: BibleRunResult,
	lang: Language,
): void {
	for (const stageOutcome of result.stages) {
		notifyStageOutcome(ctx, stageOutcome, lang)
	}
	if (result.worldTruth) {
		const rolledBack = result.worldTruth.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `世界真相：${result.worldTruth.outcome} — ${result.worldTruth.artifact}`
				: `World truth: ${result.worldTruth.outcome} — ${result.worldTruth.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
}

function notifyStageOutcome(
	ctx: ExtensionCommandContext,
	stageOutcome: BibleRunResult["stages"][number],
	lang: Language,
): void {
	for (const artifact of stageOutcome.artifacts) {
		const rolledBack = artifact.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `圣经阶段 ${stageOutcome.stage}：${artifact.outcome} — ${artifact.artifact}`
				: `Bible ${stageOutcome.stage}: ${artifact.outcome} — ${artifact.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
	if (stageOutcome.status === "rolled-back") {
		ctx.ui.notify(
			lang === "zh"
				? "门禁回滚——本次圣经运行已停止（rolled-back）。"
				: "Gate rolled back — bible run stopped (rolled-back).",
			"warning",
		)
	}
}
