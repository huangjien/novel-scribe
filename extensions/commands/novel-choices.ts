/**
 * `/novel choices` command handler. Per design §4.4 / ADR-0014.
 *
 * Parses `--tropes`, `--plot`, `--genre`, `--tags`, and `--lang=en|zh`,
 * runs the choices stage, and reports each gated artifact outcome,
 * warnings, and any rollback stop.
 */

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { type ChoicesRunResult, runNovelChoices } from "../stages/choices.ts"
import type { ChoiceStage } from "../stages/choices-corpus.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

const STAGE_ORDER: readonly ChoiceStage[] = ["tropes", "plot"]

export interface ChoicesArgs {
	stages?: readonly ChoiceStage[]
	genre?: readonly string[]
	tags?: readonly string[]
	language?: Language
}

interface ParsedState {
	tropes: boolean
	plot: boolean
	readonly genre: string[]
	readonly tags: string[]
	language?: Language
}

export function parseChoicesArgs(args: string): ChoicesArgs {
	const tokens = args
		.trim()
		.split(/\s+/)
		.filter((token) => token.length > 0)
	const state: ParsedState = { tropes: false, plot: false, genre: [], tags: [] }
	for (let i = 0; i < tokens.length; i++) {
		if (applyChoicesToken(state, tokens, i)) i++
	}
	const chosen = new Set<ChoiceStage>()
	if (state.tropes) chosen.add("tropes")
	if (state.plot) chosen.add("plot")
	const stages = chosen.size > 0 ? STAGE_ORDER.filter((stage) => chosen.has(stage)) : STAGE_ORDER
	const result: ChoicesArgs = { stages }
	if (state.genre.length > 0) result.genre = state.genre
	if (state.tags.length > 0) result.tags = state.tags
	if (state.language) result.language = state.language
	return result
}

function applyChoicesToken(state: ParsedState, tokens: readonly string[], index: number): boolean {
	const token = tokens[index] ?? ""
	if (token === "--tropes") {
		state.tropes = true
		return false
	}
	if (token === "--plot") {
		state.plot = true
		return false
	}
	if (token.startsWith("--lang=")) {
		const value = token.slice("--lang=".length)
		if (value === "en" || value === "zh") state.language = value
		return false
	}
	const next = tokens[index + 1]
	if (applyListToken(token, next, state.genre, "--genre")) return true
	if (applyListToken(token, next, state.tags, "--tags")) return true
	applyInlineListToken(token, state.genre, "--genre")
	applyInlineListToken(token, state.tags, "--tags")
	return false
}

function applyListToken(
	token: string,
	next: string | undefined,
	target: string[],
	flag: string,
): boolean {
	if (token !== flag) return false
	if (next === undefined || next.startsWith("--")) return false
	target.push(...splitList(next))
	return true
}

function applyInlineListToken(token: string, target: string[], flag: string): void {
	const prefix = `${flag}=`
	if (!token.startsWith(prefix)) return
	target.push(...splitList(token.slice(prefix.length)))
}

function splitList(value: string): string[] {
	return value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0)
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
	const lang = resolveLanguage(ctx, { flag: options.language, cwd: ctx.cwd })
	const novelRepo = resolveNovelRepo(ctx.cwd)
	ctx.ui.notify(
		lang === "zh"
			? `小说仓库：${novelRepo.path}（来源：${novelRepo.source}）`
			: `Novel repo: ${novelRepo.path} (source: ${novelRepo.source})`,
		"info",
	)

	try {
		const result = await runNovelChoices(ctx, {
			stages: options.stages,
			genre: options.genre,
			tags: options.tags,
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
	result: ChoicesRunResult,
	lang: Language,
): void {
	for (const artifact of result.artifacts) {
		const rolledBack = artifact.outcome === "rolled-back"
		ctx.ui.notify(
			lang === "zh"
				? `选择：${artifact.outcome} — ${artifact.artifact}`
				: `Choices: ${artifact.outcome} — ${artifact.artifact}`,
			rolledBack ? "warning" : "info",
		)
	}
	for (const warning of result.warnings) {
		ctx.ui.notify(warning, "warning")
	}
	if (result.status === "rolled-back") {
		ctx.ui.notify(
			lang === "zh"
				? "门禁回滚——本次选择运行已停止（rolled-back）。"
				: "Gate rolled back — choices run stopped (rolled-back).",
			"warning",
		)
	}
}
