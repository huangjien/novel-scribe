/** Chapter-frontmatter status machine (ADR-0002 / Q9). */

import { readFileSync, writeFileSync } from "node:fs"
import * as yaml from "js-yaml"

export const WORKFLOW_STATUSES = [
	"planned",
	"writing",
	"drafted",
	"human_editing",
	"edited",
	"continuity_check",
	"reviewing",
	"revision_required",
	"approved",
	"canonized",
] as const

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number]

export interface ChapterFrontmatter {
	readonly chapter?: number
	readonly status?: WorkflowStatus
	readonly title?: string
	readonly plan?: unknown
	readonly language?: string
	readonly [key: string]: unknown
}

/** Matches `---<newline><yaml><newline>---<newline><body>`. */
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
type ParsedFrontmatter = { frontmatter: ChapterFrontmatter; body: string }

export function parseFrontmatter(content: string): ParsedFrontmatter {
	const match = FRONTMATTER_RE.exec(content)
	if (!match) return { frontmatter: {}, body: content }
	const body = match[2] ?? ""
	try {
		const parsed = yaml.load(match[1] ?? "")
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
			return { frontmatter: parsed as ChapterFrontmatter, body }
		}
	} catch {}
	return { frontmatter: {}, body }
}
export function serializeFrontmatter(frontmatter: ChapterFrontmatter): string {
	const lines = ["---"]
	for (const [key, value] of Object.entries(frontmatter)) {
		if (value === undefined) continue
		lines.push(`${key}: ${renderValue(value)}`)
	}
	lines.push("---")
	return lines.join("\n")
}
function renderValue(value: unknown): string {
	if (value === null) return "null"
	if (typeof value === "object") return yaml.dump(value, { lineWidth: -1, flowLevel: 0 }).trimEnd()
	return typeof value === "string" ? JSON.stringify(value) : String(value)
}
export function getStatus(frontmatter: ChapterFrontmatter): WorkflowStatus | undefined {
	const status = frontmatter.status
	return typeof status === "string" && isWorkflowStatus(status) ? status : undefined
}
export function setStatus(
	frontmatter: ChapterFrontmatter,
	status: WorkflowStatus,
): ChapterFrontmatter {
	return { ...frontmatter, status }
}
export function applyStatus(
	filePath: string,
	newStatus: WorkflowStatus,
	fsAdapter: FsAdapter = defaultFsAdapter,
): void {
	const { frontmatter, body } = parseFrontmatter(fsAdapter.readFileSync(filePath, "utf8"))
	const rebuilt = `${serializeFrontmatter(setStatus(frontmatter, newStatus))}\n\n${body}`
	fsAdapter.writeFileSync(filePath, rebuilt, "utf8")
}
/** Merge prose into a chapter file, preserving frontmatter (ADR-0012 Q29). */
export function mergeProseIntoChapter(
	filePath: string,
	prose: string,
	fsAdapter: FsAdapter = defaultFsAdapter,
): void {
	let frontmatter: ChapterFrontmatter = { status: "human_editing" }
	try {
		const content = fsAdapter.readFileSync(filePath, "utf8")
		if (content.length > 0) {
			const parsed = parseFrontmatter(content)
			if (Object.keys(parsed.frontmatter).length > 0) frontmatter = parsed.frontmatter
		}
	} catch {}
	const rebuilt = `${serializeFrontmatter(frontmatter)}\n\n${prose}`
	fsAdapter.writeFileSync(filePath, rebuilt, "utf8")
}
interface FsAdapter {
	readFileSync: (path: string, encoding: "utf8") => string
	writeFileSync: (path: string, data: string, encoding: "utf8") => void
}
const defaultFsAdapter: FsAdapter = { readFileSync, writeFileSync }
function isWorkflowStatus(value: string): value is WorkflowStatus {
	return (WORKFLOW_STATUSES as readonly string[]).includes(value)
}
