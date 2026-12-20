/**
 * Per-route `requires_state` enforcement (ADR-0004 / route.yaml).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { validateTemplateRefs } from "../wiki/context.ts"

export interface RequiresStateCheck {
	readonly requirement: string
	readonly satisfied: boolean
	readonly reason: string
}

export interface RequiresStateReport {
	readonly satisfied: boolean
	readonly checks: readonly RequiresStateCheck[]
	readonly failed: readonly RequiresStateCheck[]
}

const CHECKERS: Record<string, (novelRepo: string) => RequiresStateCheck> = {
	"chapters.next_unapproved": checkChaptersNextUnapproved,
	"chapters.drafted_or_approved": checkChaptersDraftedOrApproved,
	"chapters.reviewed": checkChaptersReviewed,
	"chapters.plan_template_refs": checkChaptersPlanTemplateRefs,
	"workflow.pending_approval": checkWorkflowPendingApproval,
}

export function checkRequiresState(
	novelRepo: string,
	requirements: readonly string[],
): RequiresStateReport {
	const checks = requirements.map((req) => {
		const checker = CHECKERS[req]
		return checker
			? checker(novelRepo)
			: {
					requirement: req,
					satisfied: false,
					reason: `unknown requirement: "${req}" (not registered in requires-state.ts)`,
				}
	})
	const failed = checks.filter((check) => !check.satisfied)
	return { satisfied: failed.length === 0, checks, failed }
}

type ChapterStatus = "approved" | "canonized" | "drafted"

function check(requirement: string, satisfied: boolean, reason: string): RequiresStateCheck {
	return { requirement, satisfied, reason }
}

function chapterFiles(novelRepo: string): readonly { file: string; raw: string }[] {
	const dir = join(novelRepo, "chapters")
	if (!existsSync(dir)) return []
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md"))
		.map((file) => ({ file, raw: readFileSync(join(dir, file), "utf8") }))
}

function readFrontmatter(content: string): string | null {
	return /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? null
}

function readChapterStatus(frontmatter: string): ChapterStatus | null {
	for (const line of frontmatter.split("\n")) {
		const colon = line.indexOf(":")
		if (colon === -1 || line.slice(0, colon).trim() !== "status") continue
		const value = line.slice(colon + 1).trim()
		return value === "approved" || value === "canonized" || value === "drafted" ? value : null
	}
	return null
}

function extractPlanFromFrontmatter(frontmatter: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = yaml.load(frontmatter)
		if (typeof parsed !== "object" || parsed === null) return null
		const plan = (parsed as Record<string, unknown>).plan
		return typeof plan === "object" && plan !== null ? (plan as Record<string, unknown>) : null
	} catch {
		return null
	}
}

function checkChaptersPlanTemplateRefs(novelRepo: string): RequiresStateCheck {
	const requirement = "chapters.plan_template_refs"
	for (const { file, raw } of chapterFiles(novelRepo)) {
		const fm = readFrontmatter(raw)
		if (fm === null) continue
		const status = readChapterStatus(fm)
		if (status === "approved" || status === "canonized") continue
		const plan = extractPlanFromFrontmatter(fm)
		if (plan === null || Object.keys(plan).length === 0) {
			return check(
				requirement,
				true,
				`${file} has no plan yet — Planner enforces template_refs at creation (Q22)`,
			)
		}
		const result = validateTemplateRefs(plan)
		return check(requirement, result.valid, `${file}: ${result.reason}`)
	}
	return check(requirement, true, "no writable chapter found — nothing to validate")
}

function checkChaptersNextUnapproved(novelRepo: string): RequiresStateCheck {
	const requirement = "chapters.next_unapproved"
	for (const { file, raw } of chapterFiles(novelRepo)) {
		const fm = readFrontmatter(raw)
		if (fm === null) continue
		const status = readChapterStatus(fm)
		if (status === null || (status !== "approved" && status !== "canonized")) {
			return check(
				requirement,
				true,
				status === null
					? `${file} has no status set yet — ready to write`
					: `chapter ${file} is in status=${status}, available to write`,
			)
		}
	}
	return check(requirement, false, "all chapters are approved or canonized — nothing to write")
}

function checkChaptersDraftedOrApproved(novelRepo: string): RequiresStateCheck {
	const requirement = "chapters.drafted_or_approved"
	for (const { file, raw } of chapterFiles(novelRepo)) {
		const fm = readFrontmatter(raw)
		if (fm === null) continue
		const status = readChapterStatus(fm)
		if (status === "drafted" || status === "approved") {
			return check(requirement, true, `chapter ${file} is status=${status}`)
		}
	}
	return check(requirement, false, "no chapter in status=drafted or status=approved")
}

function checkChaptersReviewed(novelRepo: string): RequiresStateCheck {
	const requirement = "chapters.reviewed"
	const dir = join(novelRepo, "chapters")
	if (!existsSync(dir)) return check(requirement, false, "no chapters directory")
	for (const { file, raw } of chapterFiles(novelRepo)) {
		if (raw.includes("review:") && raw.includes("reviewedAt")) {
			return check(requirement, true, `chapter ${file} has a review: frontmatter`)
		}
	}
	return check(requirement, false, "no chapter has a review: frontmatter field")
}

function checkWorkflowPendingApproval(novelRepo: string): RequiresStateCheck {
	const requirement = "workflow.pending_approval"
	const dir = join(novelRepo, "state", "canon-changes")
	if (!existsSync(dir)) return check(requirement, false, "no canon-changes directory")
	for (const file of readdirSync(dir)) {
		if (!file.endsWith(".draft")) continue
		try {
			const parsed: unknown = yaml.load(readFileSync(join(dir, file), "utf8"))
			if (typeof parsed === "object" && parsed !== null) {
				const status = (parsed as { status?: unknown }).status
				if (status === "validated" || status === "draft") {
					return check(requirement, true, `pending draft ${file}`)
				}
			}
		} catch {}
	}
	return check(requirement, false, "no pending canon-changes drafts awaiting approval")
}
