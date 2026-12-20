/**
 * `/novel outline` command handler. Per design §4.2 / ADR-0014.
 *
 * Parses `--structure`, `--premise`, and `--lang=en|zh`, runs the
 * outline stage, and reports the selected structure, each gated
 * artifact outcome, warnings, and any rollback stop.
 */

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type OutlineRunResult, runNovelOutline } from "../stages/outline.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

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
		const value = tokens[i + 1]
		if (token === "--structure" && value !== undefined && !value.startsWith("--")) {
			result.structure = value
			i++
		} else if (token === "--premise" && value !== undefined) {
			result.premise = value
			i++
		} else {
			applyInlineFlag(result, token)
		}
	}
	return result
}

function applyInlineFlag(result: OutlineArgs, token: string): void {
	if (token.startsWith("--structure=")) {
		const value = token.slice("--structure=".length)
		if (value.length > 0) result.structure = value
	} else if (token.startsWith("--premise=")) {
		result.premise = token.slice("--premise=".length)
	} else if (token.startsWith("--lang=")) {
		const value = token.slice("--lang=".length)
		if (value === "en" || value === "zh") result.language = value
	}
}

function tokenizeArgs(input: string): string[] {
	const tokens: string[] = []
	let current = ""
	let quote: '"' | "'" | null = null
	let started = false
	for (const ch of input) {
		if (quote) {
			if (ch === quote) {
				quote = null
			} else {
				current += ch
			}
			continue
		}
		if (ch === '"' || ch === "'") {
			quote = ch
			started = true
		} else if (/\s/.test(ch)) {
			if (started) {
				tokens.push(current)
				current = ""
				started = false
			}
		} else {
			current += ch
			started = true
		}
	}
	if (started) tokens.push(current)
	return tokens
}

export async function handleNovelOutline(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { structure?: string; premise?: string; language?: Language } = {},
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
		const result = await runNovelOutline(ctx, {
			structure: options.structure,
			premise: options.premise,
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
	for (const artifact of result.artifacts) {
		const rolledBack = artifact.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `大纲：${artifact.outcome} — ${artifact.artifact}`
				: `Outline: ${artifact.outcome} — ${artifact.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
	for (const warning of result.warnings) {
		ctx.ui.notify(warning, "warning")
	}
	if (result.status === "rolled-back") {
		ctx.ui.notify(
			lang === "zh"
				? "门禁回滚——本次大纲运行已停止（rolled-back）。"
				: "Gate rolled back — outline run stopped (rolled-back).",
			"warning",
		)
	}
}
