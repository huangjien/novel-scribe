/**
 * `/novel beats` command handler. Per design §4.3 / ADR-0014.
 *
 * Parses `--chapter N`, `--chapters N`, and `--lang=en|zh`, runs the
 * beats stage, and reports each gated artifact outcome and any rollback
 * stop.
 */

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type BeatsRunResult, runNovelBeats } from "../stages/beats.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

export interface BeatsArgs {
	chapter?: number
	chapters?: number
	language?: Language
}

export function parseBeatsArgs(args: string): BeatsArgs {
	const tokens = args
		.trim()
		.split(/\s+/)
		.filter((token) => token.length > 0)
	const result: BeatsArgs = {}
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i] ?? ""
		if (applyBeatsToken(result, token, tokens[i + 1])) i++
	}
	return result
}

function applyBeatsToken(result: BeatsArgs, token: string, next: string | undefined): boolean {
	const chapterMatch = /^--(chapter|chapters)(?:=(.*))?$/.exec(token)
	if (chapterMatch) return applyChapterToken(result, chapterMatch, next)
	if (token.startsWith("--lang=")) {
		const value = token.slice("--lang=".length)
		if (value === "en" || value === "zh") result.language = value
	}
	return false
}

function applyChapterToken(
	result: BeatsArgs,
	match: RegExpExecArray,
	next: string | undefined,
): boolean {
	const key = match[1]
	const inline = match[2]
	if (key === undefined) return false
	const raw = inline ?? (next !== undefined && !next.startsWith("--") ? next : undefined)
	if (raw !== undefined) {
		const parsed = parsePositiveInteger(raw)
		if (parsed !== undefined) {
			if (key === "chapter") result.chapter = parsed
			else result.chapters = parsed
		}
	}
	return inline === undefined && raw !== undefined
}

function parsePositiveInteger(value: string): number | undefined {
	if (!/^\d+$/.test(value)) return undefined
	const parsed = Number.parseInt(value, 10)
	return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

export async function handleNovelBeats(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { chapter?: number; chapters?: number; language?: Language } = {},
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
		const result = await runNovelBeats(ctx, {
			chapter: options.chapter,
			chapters: options.chapters,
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
	result: BeatsRunResult,
	lang: Language,
): void {
	for (const artifact of result.artifacts) {
		const rolledBack = artifact.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `拍表：${artifact.outcome} — ${artifact.artifact}`
				: `Beats: ${artifact.outcome} — ${artifact.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
	if (result.status === "rolled-back") {
		ctx.ui.notify(
			lang === "zh"
				? "门禁回滚——本次拍表运行已停止（rolled-back）。"
				: "Gate rolled back — beats run stopped (rolled-back).",
			"warning",
		)
	}
}
