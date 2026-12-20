/** Canon Change lifecycle (Q8 + ADR-0002): draft → validate → approve → apply. */

import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import {
	type CanonChange,
	type CanonChangeKind,
	SchemaValidationError,
	validateEnum,
	validateNonEmpty,
	validateRecord,
} from "./schemas.ts"

export interface ProposeCanonChangeInput {
	readonly id: string
	readonly kind: CanonChangeKind
	readonly target: string
	readonly payload: Record<string, unknown>
	readonly rationale: string
	readonly proposed_in_chapter: number
	readonly chapter_file: string
	readonly proposed_by?: "writer" | "author"
}
export interface ApplyCanonChangeResult {
	readonly change: CanonChange
	readonly applied_path: string
}

const CHANGE_DIR = "state/canon-changes"
const PROPOSED_KINDS = (
	"character_belief_added,character_belief_revised,world_fact_added,foreshadowing_planted," +
	"foreshadowing_revealed,thread_opened,thread_resolved,timeline_event"
).split(",") as CanonChangeKind[]

export function proposeCanonChange(novelRepo: string, input: ProposeCanonChangeInput): string {
	validateNonEmpty(input.id, "id")
	validateEnum(input.kind, PROPOSED_KINDS, "kind")
	validateNonEmpty(input.target, "target")
	validateNonEmpty(input.rationale, "rationale")
	validateRecord(input.payload, "payload")
	const draft: CanonChange = {
		id: input.id,
		kind: input.kind,
		status: "draft",
		proposed_in_chapter: input.proposed_in_chapter,
		approved_in_chapter: null,
		proposed_by: input.proposed_by ?? "writer",
		target: input.target,
		payload: input.payload,
		rationale: input.rationale,
		provenance: {
			proposal_file: `${input.id}.yaml.draft`,
			chapter_file: input.chapter_file,
		},
	}
	const dir = join(novelRepo, CHANGE_DIR)
	mkdirSync(dir, { recursive: true })
	const draftPath = join(dir, `${input.id}.yaml.draft`)
	writeFileSync(draftPath, serialize(draft), "utf8")
	return draftPath
}

export function listDraftCanonChanges(novelRepo: string): CanonChange[] {
	const dir = join(novelRepo, CHANGE_DIR)
	if (!existsSync(dir)) return []
	const out: CanonChange[] = []
	for (const name of readdirSync(dir)) {
		if (!name.endsWith(".draft")) continue
		const parsed = yaml.load(readFileSync(join(dir, name), "utf8"))
		if (isCanonChangeShape(parsed)) out.push(parsed)
	}
	return out
}

export function applyCanonChange(
	novelRepo: string,
	changeId: string,
	approved_in_chapter: number,
): ApplyCanonChangeResult {
	const dir = join(novelRepo, CHANGE_DIR)
	const draftPath = join(dir, `${changeId}.yaml.draft`)
	if (!existsSync(draftPath)) throw new Error(`No draft proposal for ${changeId}`)
	const parsed = yaml.load(readFileSync(draftPath, "utf8"))
	if (!isCanonChangeShape(parsed)) {
		throw new SchemaValidationError("draft is malformed", `${CHANGE_DIR}/${changeId}.yaml.draft`)
	}
	if (parsed.status !== "validated" && parsed.status !== "draft") {
		throw new Error(`Canon change ${changeId} cannot move from ${parsed.status} to approved`)
	}
	const approved: CanonChange = { ...parsed, status: "approved", approved_in_chapter }
	const finalPath = join(dir, `${changeId}.yaml`)
	writeFileSync(finalPath, serialize(approved), "utf8")
	if (existsSync(draftPath)) renameSync(draftPath, join(dir, `${changeId}.yaml.applied.bak`))
	return { change: approved, applied_path: finalPath }
}

export function deprecateCanonChange(novelRepo: string, changeId: string, reason: string): void {
	const path = join(novelRepo, CHANGE_DIR, `${changeId}.yaml`)
	if (!existsSync(path)) return
	const parsed = yaml.load(readFileSync(path, "utf8"))
	if (!isCanonChangeShape(parsed)) return
	const enriched = { ...parsed, status: "deprecated", _deprecation_reason: reason }
	writeFileSync(path, serialize(enriched), "utf8")
}

const serialize = (change: object): string => yaml.dump(change, { lineWidth: 100, noRefs: true })

function isCanonChangeShape(value: unknown): value is CanonChange {
	if (typeof value !== "object" || value === null) return false
	const v = value as Record<string, unknown>
	return (
		["id", "kind", "status", "target"].every((k) => typeof v[k] === "string") &&
		typeof v.proposed_in_chapter === "number"
	)
}
