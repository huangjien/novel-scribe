import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import type { EditorInjection } from "../editor/open.ts"
import type { Language } from "../i18n/index.ts"
import { type BeatsRunResult, runNovelBeats } from "../stages/beats.ts"
import {
	artifactsToStepArtifacts,
	makeStepResult,
	readLangFlag,
	reportArtifacts,
	reportRollback,
	runStageCommand,
	tokenizeArgs,
} from "./common.ts"

export interface BeatsArgs {
	chapter?: number
	chapters?: number
	language?: Language
}

export function parseBeatsArgs(args: string): BeatsArgs {
	const tokens = tokenizeArgs(args)
	const result: BeatsArgs = {}
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i] ?? ""
		const match = /^--(chapter|chapters)(?:=(.*))?$/.exec(token)
		if (match) {
			i += applyChapterToken(result, match, tokens[i + 1])
		}
	}
	const language = readLangFlag(tokens)
	if (language) result.language = language
	return result
}

function applyChapterToken(
	result: BeatsArgs,
	match: RegExpExecArray,
	next: string | undefined,
): number {
	const key = match[1]
	const inline = match[2]
	if (key === undefined) return 0
	const raw = inline ?? (next !== undefined && !next.startsWith("--") ? next : undefined)
	if (raw === undefined) return 0
	if (!/^\d+$/.test(raw)) return inline === undefined ? 1 : 0
	const parsed = Number.parseInt(raw, 10)
	if (!Number.isInteger(parsed) || parsed <= 0) return inline === undefined ? 1 : 0
	if (key === "chapter") result.chapter = parsed
	else result.chapters = parsed
	return inline === undefined ? 1 : 0
}

export async function handleNovelBeats(
	ctx: ExtensionCommandContext,
	injection?: EditorInjection,
	options: { chapter?: number; chapters?: number; language?: Language } = {},
): Promise<void> {
	await runStageCommand(
		ctx,
		{ language: options.language },
		(lang) =>
			runNovelBeats(ctx, {
				chapter: options.chapter,
				chapters: options.chapters,
				language: lang,
				injection,
			}),
		(result, lang) => notifyRunResult(ctx, result, lang),
		{
			step: "beats",
			build: (result, _lang, repoPath) =>
				makeStepResult({
					step: "beats",
					repoPath,
					status: result.status === "approved" ? "ok" : "waiting_for_author",
					summary: `Beats ${result.status}: ${result.artifacts.length} artifact(s)`,
					artifacts: artifactsToStepArtifacts(result.artifacts),
					sections: [],
					nextActions: ["novel plan", "novel status rebuild"],
				}),
		},
	)
}

function notifyRunResult(
	ctx: ExtensionCommandContext,
	result: BeatsRunResult,
	lang: Language,
): void {
	reportArtifacts(ctx, lang, { en: "Beats", zh: "拍表" }, result.artifacts)
	if (result.status === "rolled-back") reportRollback(ctx, lang, "beats")
}
