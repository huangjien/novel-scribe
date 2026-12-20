import { basename } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { openInBrowser } from "../../packages/core/browser.ts"
import { writeStepOutput } from "../../packages/core/render.ts"
import { approveChapter } from "../../packages/core/workflow/approve.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { makeStepResult, readLangFlag, tokenizeArgs } from "./common.ts"

export interface ApproveArgs {
	readonly chapter?: string
	readonly language?: Language
}

export function parseApproveArgs(args: string): ApproveArgs {
	const tokens = tokenizeArgs(args)
	const chapter = tokens.find((token) => !token.startsWith("--"))
	const language = readLangFlag(tokens)
	return {
		...(chapter ? { chapter } : {}),
		...(language ? { language } : {}),
	}
}

function chapterId(value: string): string {
	const name = basename(value)
	return name.endsWith(".md") ? name.slice(0, -3) : name
}

export async function handleNovelApprove(
	ctx: ExtensionCommandContext,
	options: ApproveArgs = {},
): Promise<void> {
	const lang = resolveLanguage(ctx, { flag: options.language, cwd: ctx.cwd })
	const zh = lang === "zh"
	const pick = (zhText: string, enText: string) => (zh ? zhText : enText)
	if (!options.chapter) {
		ctx.ui.notify(
			pick("用法：/novel approve <chapter>", "Usage: /novel approve <chapter>"),
			"error",
		)
		return
	}
	const repo = resolveNovelRepo(ctx.cwd).path
	const chapter = chapterId(options.chapter)
	try {
		const result = approveChapter(repo, chapter)
		const output = await writeStepOutput(
			repo,
			makeStepResult({
				step: "approve",
				repoPath: repo,
				status: "ok",
				summary: `Chapter ${chapter} approved (score ${result.report.score})`,
				artifacts: [
					{ path: `chapters/${chapter}.md`, kind: "markdown" },
					{ path: `state/quality/chapter-${chapter}.yaml`, kind: "yaml" },
				],
				sections: [
					{
						heading: "Quality",
						body: `score: ${result.report.score}\nverdict: ${result.report.verdict}`,
					},
				],
				nextActions: ["novel status"],
			}),
			{ openBrowser: openInBrowser },
		)
		ctx.ui.notify(
			pick(
				`第 ${chapter} 章已批准（质量分 ${result.report.score}）。HTML：${output.html_path}`,
				`Chapter ${chapter} approved (quality score ${result.report.score}). HTML: ${output.html_path}`,
			),
			"info",
		)
	} catch (error) {
		ctx.ui.notify(error instanceof Error ? error.message : String(error), "error")
	}
}
