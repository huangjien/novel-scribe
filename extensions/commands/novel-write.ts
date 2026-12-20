import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { rebuildProjectStatus } from "../../packages/core/status.ts"
import { type EditorInjection, openInEditor } from "../editor/open.ts"
import { DEFAULT_LANGUAGE, helpText, type Language, resolveLanguage } from "../i18n/index.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { applyStatus, getStatus, parseFrontmatter } from "../workflow/status.ts"

const CHAPTERS_DIR = "chapters"

export interface NextChapter {
	readonly chapterPath: string
	readonly created: boolean
	readonly chapterNumber: number
}

/** Lowest-numbered non-terminal chapter, creating one if needed. */
export function findNextChapter(novelRepo: string): NextChapter {
	const chaptersDir = join(novelRepo, CHAPTERS_DIR)
	if (!existsSync(chaptersDir)) {
		return { chapterPath: createChapterFile(chaptersDir, 1), created: true, chapterNumber: 1 }
	}
	const files = readdirSync(chaptersDir)
		.filter((f) => f.endsWith(".md"))
		.sort()
	for (const file of files) {
		const path = join(chaptersDir, file)
		const { frontmatter } = parseFrontmatter(readFileIfExists(path))
		const status = getStatus(frontmatter)
		if (status !== "approved" && status !== "canonized") {
			const chapterNumber = extractChapterNumber(frontmatter, file)
			return { chapterPath: path, created: false, chapterNumber }
		}
	}
	const nextNumber = files.length + 1
	const next = createChapterFile(chaptersDir, nextNumber)
	return { chapterPath: next, created: true, chapterNumber: nextNumber }
}
function createChapterFile(chaptersDir: string, chapterNumber: number): string {
	mkdirSync(chaptersDir, { recursive: true })
	const path = join(chaptersDir, `${String(chapterNumber).padStart(4, "0")}.md`)
	const frontmatter = `---\nchapter: ${chapterNumber}\nstatus: planned\n---\n\n# Chapter ${chapterNumber}\n\n`
	writeFileSync(path, frontmatter, "utf8")
	return path
}
function readFileIfExists(path: string): string {
	try {
		return readFileSync(path, "utf8")
	} catch {
		return ""
	}
}
function extractChapterNumber(frontmatter: { chapter?: unknown }, filename: string): number {
	if (typeof frontmatter.chapter === "number") return frontmatter.chapter
	const match = /^(\d+)\.md$/.exec(filename)
	return match?.[1] ? Number.parseInt(match[1], 10) : 0
}

export async function handleNovelWrite(
	ctx: ExtensionCommandContext,
	injection: EditorInjection | undefined,
	options: { language?: Language } = {},
): Promise<void> {
	const lang = resolveLanguage(ctx, { flag: options.language ?? DEFAULT_LANGUAGE, cwd: ctx.cwd })
	const zh = lang === "zh"
	const pick = (zhText: string, enText: string) => (zh ? zhText : enText)
	const novelRepo = resolveNovelRepo(ctx.cwd)
	ctx.ui.notify(
		pick(
			`小说仓库：${novelRepo.path}（来源：${novelRepo.source}）`,
			`Novel repo: ${novelRepo.path} (source: ${novelRepo.source})`,
		),
		"info",
	)
	const next = findNextChapter(novelRepo.path)
	const label = next.created
		? pick("已新建章节", "Created new chapter")
		: pick("正在打开章节", "Opening chapter")
	ctx.ui.notify(`${label} ${next.chapterNumber}: ${next.chapterPath}`, "info")
	const result = await openInEditor(next.chapterPath, injection)
	if (!result.saved) {
		ctx.ui.notify(
			pick(
				`编辑器未保存即退出——第 ${next.chapterNumber} 章未标记为 drafted。`,
				`Editor exited without saving — chapter ${next.chapterNumber} not marked drafted.`,
			),
			"warning",
		)
		return
	}
	applyStatus(next.chapterPath, "drafted")
	rebuildProjectStatus(novelRepo.path)
	ctx.ui.notify(
		pick(
			`已保存。第 ${next.chapterNumber} 章状态标记为 drafted（耗时 ${result.durationMs}ms）。`,
			`Saved. Chapter ${next.chapterNumber} marked status: drafted (took ${result.durationMs}ms).`,
		),
		"info",
	)
}

export { helpText }
