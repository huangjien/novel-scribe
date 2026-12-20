import { basename } from "node:path"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { openInBrowser } from "../../packages/core/browser.ts"
import {
	findModelConfigPath,
	loadModelConfig,
	QualityError,
	type QualityReport,
} from "../../packages/core/quality.ts"
import { parseQualityResponse } from "../../packages/core/quality-response.ts"
import { evaluateChapterQuality } from "../../packages/core/quality-runner.ts"
import { writeStepOutput } from "../../packages/core/render.ts"
import { extractTextFromResult } from "../agents/common.ts"
import { type Language, resolveLanguage } from "../i18n/index.ts"
import { loadStagePrompt } from "../i18n/prompts.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { formatRunSummary, registerStageTool } from "./common.ts"

function chapterIdFromParam(value: string): string {
	const name = basename(value)
	return name.endsWith(".md") ? name.slice(0, -3) : name
}

export function registerQualityTool(pi: ExtensionAPI): void {
	registerStageTool(pi, {
		name: "delegate_to_quality",
		parameters: Type.Object({
			chapter_id: Type.String({ description: "4-digit chapter id or path to the chapter file." }),
			language: Type.Optional(
				Type.Union([Type.Literal("en"), Type.Literal("zh")], {
					description: "Override the working language for this call.",
				}),
			),
		}),
		async run(ctx, rawParams, signal) {
			const params = rawParams as { chapter_id: string; language?: Language }
			const repo = resolveNovelRepo(ctx.cwd).path
			const lang = resolveLanguage(ctx, { flag: params.language, cwd: ctx.cwd })
			const config = loadModelConfig(findModelConfigPath(repo, ctx.cwd))
			const chapter = chapterIdFromParam(params.chapter_id)
			const system = loadStagePrompt("quality", lang)
			const result = await evaluateChapterQuality({
				repo,
				chapter,
				config,
				callQc: async (request) => {
					const qcModel = ctx.modelRegistry.find(request.qcModel.provider, request.qcModel.model)
					if (!qcModel) {
						throw new QualityError(
							"MODEL_NOT_FOUND",
							`QC model not available: ${request.qcModel.provider}/${request.qcModel.model}`,
						)
					}
					const userMessage = `Working language: ${lang}\nChapter: ${request.chapter}\n\n${request.content}`
					const response = await ctx.modelRegistry.complete(
						qcModel,
						{
							systemPrompt: system,
							messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
						},
						signal ? { signal } : {},
					)
					return parseQualityResponse(extractTextFromResult(response), lang, system, userMessage)
				},
			})
			const report: QualityReport = result.report
			const output = await writeStepOutput(
				repo,
				{
					schema_version: 1,
					run_id: `run-quality-${Date.now()}`,
					step: "quality",
					project: basename(repo),
					status: report.verdict === "pass" ? "ok" : "waiting_for_author",
					summary: `Chapter ${chapter}: score ${report.score} (${report.verdict})`,
					inputs: { chapter, producer: report.producer_model, qc: report.qc_model },
					artifacts: [{ path: `state/quality/chapter-${chapter}.yaml`, kind: "yaml" }],
					sections: [
						{
							heading: "Axes",
							body: Object.entries(report.axes)
								.map(([axis, score]) => `${axis}: ${score}`)
								.join("\n"),
						},
					],
					quality: report,
					warnings: [],
					next_actions: ["novel status rebuild"],
					generated_at: report.created_at,
				},
				{ openBrowser: openInBrowser },
			)
			return {
				content: [
					{
						type: "text",
						text: formatRunSummary(
							lang,
							{
								en: `Quality report: ${result.reportPath}`,
								zh: `质量报告：${result.reportPath}`,
							},
							[
								`chapter: ${chapter}`,
								`score: ${report.score} (${report.verdict})`,
								`html: ${output.html_path}`,
							],
						),
					},
				],
				details: { report, reportPath: result.reportPath, htmlPath: output.html_path },
			}
		},
	})
}
