import { basename } from "node:path"
import { DEFAULT_LANGUAGE, type Language, localizedError, statusDisplay } from "../i18n/index.ts"
import { loadAgentPrompt } from "../i18n/prompts.ts"
import { composeSceneContext, isDraftable, type SceneContext } from "../novel/context.ts"
import { appendRecapEntry, summarizeProseForRecap } from "../novel/recap.ts"
import {
	type InjectWikiOptions,
	type WikiInjection,
	WRITER_TABLES,
	writerWikiQuery,
} from "../wiki/context.ts"
import { validateTemplateRefs } from "../wiki/template-refs.ts"
import { applyStatus, mergeProseIntoChapter } from "../workflow/status.ts"
import { emitAgentStepReport } from "./reporting.ts"

const CHAPTER_FILE_RE = /^(\d+)\.md$/

export interface WriterAgentDeps {
	readonly cwd: string
	readonly complete: (
		systemPrompt: string,
		userMessage: string,
		signal?: AbortSignal,
	) => Promise<string>
	readonly injectWiki: (query: string, options: InjectWikiOptions) => Promise<WikiInjection>
	readonly notify?: (message: string, level?: "info" | "warning" | "error") => void
}

export interface WriterAgentOptions {
	readonly chapterId: string
	readonly input?: string
	readonly language: Language
	readonly signal?: AbortSignal
}

export interface WriterAgentResult {
	readonly text: string
	readonly details: Record<string, unknown>
}

export async function runWriterAgent(
	deps: WriterAgentDeps,
	options: WriterAgentOptions,
): Promise<WriterAgentResult> {
	const lang = options.language
	const scene = composeSceneContext({ chapterPath: options.chapterId, cwd: deps.cwd })
	if (!isDraftable(scene.status)) {
		localizedError(DEFAULT_LANGUAGE, "editor_chapter_approved", [
			"delegate_to_writer",
			scene.status ?? "(unknown)",
		])
	}
	if (Object.keys(scene.plan).length > 0 && !validateTemplateRefs(scene.plan).valid) {
		localizedError(lang, "plan_missing_template_refs", "delegate_to_writer")
	}
	const wiki = await deps.injectWiki(writerWikiQuery(scene), {
		tables: WRITER_TABLES,
		language: lang,
	})
	const message = buildWriterUserMessage(scene, wiki, options.input, lang)
	const rawProse = await deps.complete(loadAgentPrompt("writer", lang), message, options.signal)
	const finalProse = rawProse.trim()
	if (finalProse.length === 0) localizedError(lang, "editor_no_prose", "delegate_to_writer")
	mergeProseIntoChapter(scene.chapterPath, finalProse)
	applyStatus(scene.chapterPath, "human_editing")
	const chapterNumber = scene.chapterNumber ?? extractChapterNumber(scene.chapterPath)
	const recapPath = appendRecapEntry(
		scene.novelRepo,
		chapterNumber,
		summarizeProseForRecap(finalProse),
	)
	const wordCount = finalProse.split(/\s+/).length
	await emitAgentStepReport(
		{
			repoPath: scene.novelRepo,
			step: "draft",
			status: "ok",
			summary: `Drafted ${wordCount} words for chapter ${chapterNumber ?? "?"}`,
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
		},
		{ notify: deps.notify },
	)
	const statusLabel = statusDisplay(lang, "human_editing")
	const text =
		lang === "zh"
			? `已为 ${scene.chapterPath} 起草 ${wordCount} 字。状态 → ${statusLabel}。`
			: `Drafted ${wordCount} words into ${scene.chapterPath}. Status → ${statusLabel}.`
	return {
		text,
		details: {
			chapterPath: scene.chapterPath,
			wordCount,
			pov: scene.pov,
			language: lang,
			wikiPicks: wiki.wikiReferences ? wiki.wikiReferences.picks.length : 0,
			wikiDegraded: wiki.wikiReferences === null,
			recapPath,
		},
	}
}

function extractChapterNumber(path: string): number | null {
	const match = CHAPTER_FILE_RE.exec(basename(path))
	if (!match?.[1]) return null
	const value = Number.parseInt(match[1], 10)
	return Number.isInteger(value) ? value : null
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
	return `Working language: ${lang}\nScene context (deterministic, Q7 + Q21):\n\`\`\`\n${JSON.stringify(
		{ ...packet, wikiReferences: wiki.wikiReferences },
		null,
		2,
	)}\n\`\`\`\n${wiki.wikiWarning ? `\nWarning: ${wiki.wikiWarning}` : ""}\n${input ? `\nUser note: ${input}` : ""}\n${closing}`
}
