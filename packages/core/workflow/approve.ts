import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import type { QualityReport } from "../quality.ts"
import { assertChapterQualityPass } from "../quality-gate.ts"
import { rebuildProjectStatus } from "../status.ts"
import { applyStatus, getStatus, parseFrontmatter } from "./status.ts"
import { canTransition } from "./transitions.ts"

export class WorkflowGateError extends Error {
	readonly code: string
	constructor(code: string, message: string) {
		super(message)
		this.name = "WorkflowGateError"
		this.code = code
	}
}

export function approveChapter(
	repo: string,
	chapter: string,
): { readonly chapter: string; readonly status: "approved"; readonly report: QualityReport } {
	if (!/^\d{4}$/.test(chapter)) {
		throw new WorkflowGateError("CHAPTER_ID_INVALID", `chapter must be a 4-digit id: ${chapter}`)
	}
	const root = resolve(repo)
	const chapterPath = join(root, "chapters", `${chapter}.md`)
	if (!existsSync(chapterPath)) {
		throw new WorkflowGateError("CHAPTER_MISSING", `chapter file not found: ${chapterPath}`)
	}
	const { frontmatter } = parseFrontmatter(readFileSync(chapterPath, "utf8"))
	const current = getStatus(frontmatter)
	if (!current) {
		throw new WorkflowGateError(
			"CHAPTER_STATUS_MISSING",
			`chapter ${chapter} has no workflow status`,
		)
	}
	if (current === "approved" || current === "canonized") {
		throw new WorkflowGateError(
			"CHAPTER_ALREADY_APPROVED",
			`chapter ${chapter} is already ${current}`,
		)
	}
	const transition = canTransition(current, "approved")
	if (!transition.ok) {
		throw new WorkflowGateError(
			"WORKFLOW_TRANSITION_INVALID",
			`chapter ${chapter} cannot move from ${current} to approved: ${transition.reason}`,
		)
	}
	const report = assertChapterQualityPass(root, chapter)
	applyStatus(chapterPath, "approved")
	rebuildProjectStatus(root)
	return { chapter, status: "approved", report }
}
