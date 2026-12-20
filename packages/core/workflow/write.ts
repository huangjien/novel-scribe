import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type EditorInjection, openInEditor } from "../editor/open.ts"
import { rebuildProjectStatus } from "../status.ts"
import { applyStatus, getStatus, parseFrontmatter } from "./status.ts"

const CHAPTERS_DIR = "chapters"

export interface NextChapter {
	readonly chapterPath: string
	readonly created: boolean
	readonly chapterNumber: number
}

export interface WriteNextChapterResult extends NextChapter {
	readonly saved: boolean
	readonly durationMs: number
}

export function findNextChapter(novelRepo: string): NextChapter {
	const chaptersDir = join(novelRepo, CHAPTERS_DIR)
	if (!existsSync(chaptersDir)) {
		return { chapterPath: createChapterFile(chaptersDir, 1), created: true, chapterNumber: 1 }
	}
	const files = readdirSync(chaptersDir)
		.filter((file) => file.endsWith(".md"))
		.sort()
	for (const file of files) {
		const path = join(chaptersDir, file)
		const { frontmatter } = parseFrontmatter(readFileIfExists(path))
		const status = getStatus(frontmatter)
		if (status !== "approved" && status !== "canonized") {
			return {
				chapterPath: path,
				created: false,
				chapterNumber: extractChapterNumber(frontmatter, file),
			}
		}
	}
	const nextNumber = files.length + 1
	return {
		chapterPath: createChapterFile(chaptersDir, nextNumber),
		created: true,
		chapterNumber: nextNumber,
	}
}

export async function writeNextChapter(
	novelRepo: string,
	injection?: EditorInjection,
	next: NextChapter = findNextChapter(novelRepo),
): Promise<WriteNextChapterResult> {
	const editor = await openInEditor(next.chapterPath, injection)
	if (editor.saved) {
		applyStatus(next.chapterPath, "drafted")
		rebuildProjectStatus(novelRepo)
	}
	return { ...next, saved: editor.saved, durationMs: editor.durationMs }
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
