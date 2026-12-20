/**
 * Shared command plumbing for `/novel bible|outline|beats|choices`.
 */

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import type { StageArtifactResult } from "../stages/artifacts.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

export const STAGE_LABELS: Record<string, { readonly en: string; readonly zh: string }> = {
	bible: { en: "Bible", zh: "圣经" },
	outline: { en: "Outline", zh: "大纲" },
	beats: { en: "Beats", zh: "拍表" },
	choices: { en: "Choices", zh: "选择" },
}

export function tokenizeArgs(input: string): string[] {
	const tokens: string[] = []
	let current = ""
	let quote: '"' | "'" | null = null
	let started = false
	for (const ch of input) {
		if (quote) {
			if (ch === quote) quote = null
			else current += ch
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

export function readLangFlag(tokens: readonly string[]): Language | undefined {
	for (const token of tokens) {
		if (!token.startsWith("--lang=")) continue
		const value = token.slice("--lang=".length)
		if (value === "en" || value === "zh") return value
	}
	return undefined
}

export function readOptionValue(
	tokens: readonly string[],
	index: number,
	flag: string,
): { value: string; consumed: number } | null {
	const token = tokens[index] ?? ""
	if (token === flag) {
		const next = tokens[index + 1]
		if (next === undefined || next.startsWith("--")) return null
		return { value: next, consumed: 1 }
	}
	const prefix = `${flag}=`
	if (!token.startsWith(prefix)) return null
	return { value: token.slice(prefix.length), consumed: 0 }
}

export function splitList(value: string): string[] {
	return value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0)
}

export async function runStageCommand<T>(
	ctx: ExtensionCommandContext,
	options: { language?: Language },
	run: (lang: Language) => Promise<T>,
	report: (result: T, lang: Language) => void,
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
		report(await run(lang), lang)
	} catch (err) {
		ctx.ui.notify((err as Error).message, "error")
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
