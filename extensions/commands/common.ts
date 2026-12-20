import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { openInBrowser } from "../../packages/core/browser.ts"
import { type StepResult, writeStepOutput } from "../../packages/core/render.ts"
import { rebuildProjectStatus } from "../../packages/core/status.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import type { StageArtifactResult } from "../stages/artifacts.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

export * from "../../packages/core/commands/common.ts"

import { STAGE_LABELS } from "../../packages/core/commands/common.ts"

export interface StageStepEmitter<T> {
	readonly step: string
	readonly build: (result: T, lang: Language, repoPath: string) => StepResult
}

export async function runStageCommand<T>(
	ctx: ExtensionCommandContext,
	options: { language?: Language },
	run: (lang: Language) => Promise<T>,
	report: (result: T, lang: Language) => void,
	emit?: StageStepEmitter<T>,
): Promise<void> {
	const lang = resolveLanguage(ctx, { flag: options.language, cwd: ctx.cwd })
	const repo = resolveNovelRepo(ctx.cwd)
	ctx.ui.notify(
		lang === "zh"
			? `小说仓库：${repo.path}（来源：${repo.source}）`
			: `Novel repo: ${repo.path} (source: ${repo.source})`,
		"info",
	)
	try {
		const result = await run(lang)
		report(result, lang)
		rebuildProjectStatus(repo.path)
		if (emit) await emitStageHtml(ctx, repo.path, lang, result, emit)
	} catch (err) {
		ctx.ui.notify((err as Error).message, "error")
	}
}

async function emitStageHtml<T>(
	ctx: ExtensionCommandContext,
	repoPath: string,
	lang: Language,
	result: T,
	emit: StageStepEmitter<T>,
): Promise<void> {
	try {
		const output = await writeStepOutput(repoPath, emit.build(result, lang, repoPath), {
			openBrowser: openInBrowser,
		})
		ctx.ui.notify(`HTML: ${output.html_path}`, "info")
	} catch (err) {
		ctx.ui.notify(
			(lang === "zh" ? "HTML 输出失败：" : "HTML output failed: ") +
				(err instanceof Error ? err.message : String(err)),
			"warning",
		)
	}
}

export function reportArtifacts(
	ctx: ExtensionCommandContext,
	lang: Language,
	label: { readonly en: string; readonly zh: string },
	artifacts: readonly StageArtifactResult[],
): void {
	for (const artifact of artifacts) {
		const rolledBack = artifact.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `${label.zh}：${artifact.outcome} — ${artifact.artifact}`
				: `${label.en}: ${artifact.outcome} — ${artifact.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
}

export function reportRollback(
	ctx: ExtensionCommandContext,
	lang: Language,
	kind: keyof typeof STAGE_LABELS,
): void {
	const label = STAGE_LABELS[kind] ?? { en: kind, zh: kind }
	ctx.ui.notify(
		lang === "zh"
			? `门禁回滚——本次${label.zh}运行已停止（rolled-back）。`
			: `Gate rolled back — ${label.en.toLowerCase()} run stopped (rolled-back).`,
		"warning",
	)
}

export function reportWarnings(ctx: ExtensionCommandContext, warnings: readonly string[]): void {
	for (const warning of warnings) ctx.ui.notify(warning, "warning")
}
