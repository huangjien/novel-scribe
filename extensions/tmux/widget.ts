/** Phase 7 status widget: resumable chapters, story lines, canon dockets. */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import { listResumableChapters, type ResumableChapter } from "../novel/resume-scan.ts"
import { type ResolvedNovelRepo, resolveNovelRepo } from "../state/path-resolver.ts"

export interface WidgetState {
	readonly novelRepo: string
	readonly resumable: readonly ResumableChapter[]
	readonly activeStoryLines: readonly string[]
	readonly pendingCanonDrafts: readonly string[]
}
export interface WidgetLine {
	readonly text: string
	readonly tone: "info" | "warning" | "error" | "muted"
}

const NONE_STORY_LINES = "Active story lines: (none — story/story-lines.yaml missing or empty)"
const NONE_CANON = "Pending canon drafts: (none)"

function pushSection(
	lines: WidgetLine[],
	title: string,
	items: readonly string[],
	noneText: string,
	tone: "info" | "warning",
): void {
	lines.push({ text: "", tone: "muted" })
	lines.push(
		items.length === 0
			? { text: noneText, tone: "muted" }
			: { text: `${title} (${items.length}): ${items.join(", ")}`, tone },
	)
}
export function buildWidgetLines(state: WidgetState): readonly WidgetLine[] {
	const lines: WidgetLine[] = [{ text: `pi-novel-scribe · ${state.novelRepo}`, tone: "info" }]
	if (state.resumable.length === 0) {
		lines.push({
			text: "Resumable chapters: (none — all chapters approved or canonized)",
			tone: "muted",
		})
	} else {
		lines.push({ text: `Resumable chapters (${state.resumable.length}):`, tone: "info" })
		for (const r of state.resumable) {
			const file = r.chapterPath.split("/").pop() ?? r.chapterPath
			lines.push({
				text: `  ch ${r.chapterNumber ?? "?"}  ${file}  [${r.status}]`,
				tone: "warning",
			})
		}
	}
	pushSection(lines, "Active story lines", state.activeStoryLines, NONE_STORY_LINES, "info")
	pushSection(lines, "Pending canon drafts", state.pendingCanonDrafts, NONE_CANON, "warning")
	return lines
}

export async function collectWidgetState(cwd: string): Promise<WidgetState | null> {
	let novelRepoResult: ResolvedNovelRepo | null
	try {
		novelRepoResult = resolveNovelRepo(cwd)
	} catch {
		return null
	}
	const novelRepo = novelRepoResult.path
	return {
		novelRepo,
		resumable: listResumableChapters(novelRepo),
		activeStoryLines: readActiveStoryLines(novelRepo),
		pendingCanonDrafts: readPendingCanonDrafts(novelRepo),
	}
}

const isStoryLine = (l: unknown): l is { id: unknown; active?: unknown } =>
	typeof l === "object" && l !== null && "id" in l
function readActiveStoryLines(novelRepo: string): readonly string[] {
	try {
		const parsed: unknown = yaml.load(
			readFileSync(join(novelRepo, "story", "story-lines.yaml"), "utf8"),
		)
		if (typeof parsed !== "object" || parsed === null || !("lines" in parsed)) return []
		const lines = parsed.lines
		if (!Array.isArray(lines)) return []
		return lines
			.filter(isStoryLine)
			.filter((l) => l.active !== false)
			.map((l) => String(l.id))
	} catch {
		return []
	}
}
function readPendingCanonDrafts(novelRepo: string): readonly string[] {
	const dir = join(novelRepo, "state", "canon-changes")
	if (!existsSync(dir)) return []
	const out: string[] = []
	for (const file of readdirSync(dir)) {
		if (!file.endsWith(".draft")) continue
		try {
			const parsed: unknown = yaml.load(readFileSync(join(dir, file), "utf8"))
			if (typeof parsed !== "object" || parsed === null || !("status" in parsed)) continue
			const status = parsed.status
			if (status === "validated" || status === "draft") {
				out.push(file.replace(/\.yaml\.draft$/, ""))
			}
		} catch {}
	}
	return out
}
export function registerStatusWidget(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx: ExtensionContext) => {
		const state = await collectWidgetState(ctx.cwd)
		if (!state) {
			pi.sendUserMessage("pi-novel-scribe: novel repo not resolved; widget skipped.")
			return
		}
		const lines = buildWidgetLines(state)
		try {
			ctx.ui.setWidget(
				"pi-novel-scribe",
				lines.map((l) => l.text),
			)
		} catch {
			// setWidget throws in -p mode where UI is unavailable.
			ctx.ui.notify(
				`pi-novel-scribe widget skipped: ${lines.length} line(s) would have been shown in interactive mode.`,
				"info",
			)
		}
	})
}
