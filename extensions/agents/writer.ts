import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import {
	DEFAULT_LANGUAGE,
	type Language,
	localizedError,
	resolveLanguage,
	statusDisplay,
} from "../i18n/index.ts"
import { composeSceneContext, isDraftable, type SceneContext } from "../novel/context.ts"
import { appendRecapEntry, summarizeProseForRecap } from "../novel/recap.ts"
import { extractChapterNumberFromPath } from "../stages/planner-gate.ts"
import * as wikiCtx from "../wiki/context.ts"
import { applyStatus, mergeProseIntoChapter } from "../workflow/status.ts"
import * as common from "./common.ts"
import { emitAgentStep } from "./reporting.ts"

export { isDraftable }
export function registerWriterAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_writer"),
		parameters: Type.Object({
			chapter_id: Type.String({
				description:
					"Chapter filename (e.g. 0005.md) relative to novelRepo/chapters/, or an absolute path.",
			}),
			input: Type.Optional(
				Type.String({ description: "Optional user note (POV hint, scene focus, etc.)." }),
			),
			language: common.languageParam(
				"Override the working language for this call. Falls back to chapter frontmatter / settings / auto-detect.",
			),
		}),
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = rawParams as { chapter_id: string; input?: string; language?: Language }
			const model = common.requireAgentModel(ctx, "delegate_to_writer")
			const scene = composeSceneContext({ chapterPath: params.chapter_id, cwd: ctx.cwd })
			if (!isDraftable(scene.status)) {
				localizedError(DEFAULT_LANGUAGE, "editor_chapter_approved", [
					"delegate_to_writer",
					scene.status ?? "(unknown)",
				])
			}
			const lang = resolveLanguage(ctx, { flag: params.language, chapterPath: params.chapter_id })
			if (Object.keys(scene.plan).length > 0 && !wikiCtx.validateTemplateRefs(scene.plan).valid) {
				localizedError(lang, "plan_missing_template_refs", "delegate_to_writer")
			}
			const wiki = await wikiCtx.injectWikiReferences(ctx, wikiCtx.writerWikiQuery(scene), {
				tables: wikiCtx.WRITER_TABLES,
				language: lang,
			})
			const msg = buildWriterUserMessage(scene, wiki, params.input, lang)
			const rawProse = await common.completeAgentText(ctx, model, "writer", lang, msg, signal)
			const finalProse = rawProse.trim()
			if (finalProse.length === 0) localizedError(lang, "editor_no_prose", "delegate_to_writer")
			mergeProseIntoChapter(scene.chapterPath, finalProse)
			applyStatus(scene.chapterPath, "human_editing")
			const recapPath = appendRecapEntry(
				scene.novelRepo,
				scene.chapterNumber ?? extractChapterNumberFromPath(scene.chapterPath),
				summarizeProseForRecap(finalProse),
			)
			const wordCount = finalProse.split(/\s+/).length
			await emitWriterStep(ctx, scene, wordCount, recapPath)
			const statusLabel = statusDisplay(lang, "human_editing")
			const text =
				lang === "zh"
					? `已为 ${scene.chapterPath} 起草 ${wordCount} 字。状态 → ${statusLabel}。`
					: `Drafted ${wordCount} words into ${scene.chapterPath}. Status → ${statusLabel}.`
			return common.textResult(text, {
				chapterPath: scene.chapterPath,
				wordCount,
				pov: scene.pov,
				language: lang,
				wikiPicks: wiki.wikiReferences ? wiki.wikiReferences.picks.length : 0,
				wikiDegraded: wiki.wikiReferences === null,
				recapPath,
			})
		},
	})
}
async function emitWriterStep(
	ctx: ExtensionContext,
	scene: SceneContext,
	wordCount: number,
	recapPath: string | null,
): Promise<void> {
	await emitAgentStep(ctx, {
		repoPath: scene.novelRepo,
		step: "draft",
		status: "ok",
		summary: `Drafted ${wordCount} words for chapter ${scene.chapterNumber ?? "?"}`,
		artifacts: [
			{ path: scene.chapterPath, kind: "markdown" },
			...(recapPath ? [{ path: recapPath, kind: "markdown" as const }] : []),
		],
		sections: [
			{
				heading: "Draft",
				body: `words: ${wordCount}\npov: ${scene.pov ?? "-"}\nstatus: human_editing`,
			},
		],
		nextActions: ["delegate_to_critic", "/novel approve <chapter>"],
	})
}

function buildWriterUserMessage(
	scene: SceneContext,
	wiki: { wikiReferences?: unknown; wikiWarning?: string | null },
	input: string | undefined,
	lang: Language,
): string {
	const { novelRepo: _n, status: _s, wordCountBefore: _w, wikiWarning: _ww, ...packet } = scene
	const closing =
		lang === "zh"
			? "\n请用中文撰写本章节正文，使用 @scene 标记划分场景。仅输出正文。"
			: "\nWrite the chapter prose now. Use @scene markers to delineate scenes. Output ONLY prose."
	return `Working language: ${lang}\nScene context (deterministic, Q7 + Q21):\n\`\`\`\n${JSON.stringify({ ...packet, wikiReferences: wiki.wikiReferences }, null, 2)}\n\`\`\`\n${wiki.wikiWarning ? `\nWarning: ${wiki.wikiWarning}` : ""}\n${input ? `\nUser note: ${input}` : ""}\n${closing}`
}
