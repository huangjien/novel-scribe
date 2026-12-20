/** Approval gate primitive (Q8 + ADR-0002). */

import { readFileSync } from "node:fs"
import { type EditorResult, openInEditor, type SpawnFn, type StatFn } from "./open.ts"

export type ApprovalOutcome = "approved" | "approved-as-stated" | "rolled-back"

export interface GateResult {
	readonly outcome: ApprovalOutcome
	readonly before: string
	readonly after: string
	readonly saved: boolean
	readonly exitCode: number | null
	readonly durationMs: number
}
export type EditorGateStatus = { readonly saved: boolean }

/** Pure decision function extracted for testability. */
export function decideOutcome(
	before: string,
	editor: EditorGateStatus | EditorResult,
	after: string,
): ApprovalOutcome {
	if (!editor.saved) return "rolled-back"
	return after === before ? "approved-as-stated" : "approved"
}
export interface GateOptions {
	readonly filePath: string
	readonly injection?: { readonly spawn: SpawnFn; readonly stat: StatFn }
}

export async function openApprovalGate(options: GateOptions): Promise<GateResult> {
	const before = readFileSync(options.filePath, "utf8")
	const editorResult = await openInEditor(options.filePath, options.injection)
	const after = editorResult.saved ? readFileSync(options.filePath, "utf8") : before
	return {
		outcome: decideOutcome(before, editorResult, after),
		before,
		after,
		saved: editorResult.saved,
		exitCode: editorResult.exitCode,
		durationMs: editorResult.durationMs,
	}
}
