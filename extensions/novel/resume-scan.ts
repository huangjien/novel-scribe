/** Resume-on-exit scan of `<novelRepo>/chapters/` for in-flight statuses. */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export interface ResumableChapter {
	readonly chapterPath: string
	readonly chapterNumber: number | null
	readonly status: string
}

const RESUMABLE_STATUSES: Record<string, true> = {
	writing: true,
	drafted: true,
	human_editing: true,
	edited: true,
	continuity_check: true,
	reviewing: true,
	revision_required: true,
}

export function listResumableChapters(novelRepo: string): readonly ResumableChapter[] {
	const chaptersDir = join(novelRepo, "chapters")
	if (!existsSync(chaptersDir)) return []
	const files = readdirSync(chaptersDir)
		.filter((f) => f.endsWith(".md"))
		.sort()
	const out: ResumableChapter[] = []
	for (const file of files) {
		const chapterPath = join(chaptersDir, file)
		const meta = parseChapterMeta(readFileSync(chapterPath, "utf8"))
		const { status } = meta
		if (status === null || !Object.hasOwn(RESUMABLE_STATUSES, status)) continue
		out.push({ chapterPath, chapterNumber: meta.chapterNumber, status })
	}
	return out
}

function frontmatterLines(content: string): string[] {
	const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
	return m?.[1] === undefined ? [] : m[1].split("\n")
}

function parseChapterMeta(content: string): {
	status: string | null
	chapterNumber: number | null
} {
	let status: string | null = null
	let chapterNumber: number | null | undefined
	for (const line of frontmatterLines(content)) {
		const colon = line.indexOf(":")
		if (colon === -1) continue
		const key = line.slice(0, colon).trim()
		const value = line.slice(colon + 1).trim()
		if (key === "status" && status === null) {
			status = value.replace(/^"(.*)"$/, "$1")
		} else if (key === "chapter" && chapterNumber === undefined) {
			const n = Number(value)
			chapterNumber = Number.isFinite(n) ? n : null
		}
	}
	return { status, chapterNumber: chapterNumber ?? null }
}
