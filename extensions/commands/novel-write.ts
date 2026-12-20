import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { findNextChapter, writeNextChapter } from "../../packages/core/workflow/write.ts"
import type { EditorInjection } from "../editor/open.ts"
import { DEFAULT_LANGUAGE, helpText, type Language, resolveLanguage } from "../i18n/index.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"

export { findNextChapter, helpText }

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
	const result = await writeNextChapter(novelRepo.path, injection, next)
	if (!result.saved) {
		ctx.ui.notify(
			pick(
				`编辑器未保存即退出——第 ${result.chapterNumber} 章未标记为 drafted。`,
				`Editor exited without saving — chapter ${result.chapterNumber} not marked drafted.`,
			),
			"warning",
		)
		return
	}
	ctx.ui.notify(
		pick(
			`已保存。第 ${result.chapterNumber} 章状态标记为 drafted（耗时 ${result.durationMs}ms）。`,
			`Saved. Chapter ${result.chapterNumber} marked status: drafted (took ${result.durationMs}ms).`,
		),
		"info",
	)
}
