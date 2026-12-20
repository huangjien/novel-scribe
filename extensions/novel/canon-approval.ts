/** Canon approval flow (Q8): editor-as-gate integration with canon.ts. */

import { existsSync, readFileSync, unlinkSync } from "node:fs"
import { type ApprovalOutcome, decideOutcome, type EditorGateStatus } from "../editor/gate.ts"
import { applyCanonChange, listDraftCanonChanges } from "./canon.ts"

export interface ApproveCanonResult {
	readonly outcome: ApprovalOutcome
	readonly changeId: string
	readonly applied: boolean
	readonly approvedPath: string | null
}

const CHANGE_DIR = "state/canon-changes"

export function decideApproval(
	gateOutcome: ApprovalOutcome,
	draftPath: string,
	_editorResult: EditorGateStatus,
	approvedPath: string | null,
): ApproveCanonResult {
	const changeId = changeIdFromPath(draftPath)
	if (gateOutcome === "rolled-back") {
		return { outcome: "rolled-back", changeId, applied: false, approvedPath: null }
	}
	if (approvedPath === null) {
		throw new Error("decideApproval: outcome is not rolled-back but approvedPath is null")
	}
	return { outcome: gateOutcome, changeId, applied: true, approvedPath }
}

export function applyApprovalFromGate(
	draftPath: string,
	approvedInChapter: number,
	editorResult: {
		readonly saved: boolean
		readonly exitCode: number | null
		readonly durationMs: number
	},
): ApproveCanonResult {
	if (!existsSync(draftPath)) throw new Error(`No draft at ${draftPath}`)
	const before = readFileSync(draftPath, "utf8")
	const after = editorResult.saved ? readFileSync(draftPath, "utf8") : before
	const outcome = decideOutcome(before, editorResult, after)
	if (outcome === "rolled-back") {
		try {
			unlinkSync(draftPath)
		} catch {
			// best-effort cleanup
		}
		return decideApproval(outcome, draftPath, editorResult, null)
	}
	const changeId = changeIdFromPath(draftPath)
	const novelRepo = novelRepoFromDraftPath(draftPath)
	const result = applyCanonChange(novelRepo, changeId, approvedInChapter)
	return decideApproval(outcome, draftPath, editorResult, result.applied_path)
}

const changeIdFromPath = (draftPath: string): string =>
	(draftPath.split("/").pop() ?? "").replace(/\.yaml\.draft$/, "")

function novelRepoFromDraftPath(draftPath: string): string {
	const idx = draftPath.indexOf(`/${CHANGE_DIR}/`)
	if (idx === -1) throw new Error(`draftPath ${draftPath} does not contain ${CHANGE_DIR}`)
	return draftPath.slice(0, idx)
}

export { CHANGE_DIR, listDraftCanonChanges }
