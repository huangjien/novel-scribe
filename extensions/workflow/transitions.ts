/** Workflow state machine (pure, no I/O; §18 + Q9). */

import { WORKFLOW_STATUSES, type WorkflowStatus } from "./status.ts"

export interface TransitionRule {
	readonly from: WorkflowStatus
	readonly to: WorkflowStatus
	readonly rationale: string
}
/** The directed graph, listed explicitly so additions/loops stay auditable. */
const EDGES: readonly (readonly [WorkflowStatus, WorkflowStatus, string])[] = [
	["planned", "writing", "Writer starts drafting."],
	["writing", "drafted", "Writer produces a draft."],
	["drafted", "human_editing", "Editor opens for author review."],
	["human_editing", "edited", "Author closes editor with edits."],
	["human_editing", "drafted", "Author quit-no-save; treat as draft (no edits applied)."],
	["edited", "continuity_check", "Continuity validation begins."],
	["continuity_check", "drafted", "Continuity surfaced issues; return to Writer."],
	["continuity_check", "reviewing", "Continuity passed; Critic takes over."],
	["reviewing", "revision_required", "Critic found high-severity issues."],
	["reviewing", "edited", "Critic approved with no high-severity blockers."],
	["revision_required", "writing", "Revise loop — Writer takes another pass."],
	["edited", "approved", "Author approves (terminal before canonization)."],
	["approved", "canonized", "Canon committed. Append-only from here."],
]
export const TRANSITIONS: readonly TransitionRule[] = EDGES.map(([from, to, rationale]) => ({
	from,
	to,
	rationale,
}))
export type TransitionCheck = { readonly ok: boolean; readonly reason: string }

/** Can this transition happen? Returns ok=true if it's in the graph. */
export function canTransition(from: WorkflowStatus, to: WorkflowStatus): TransitionCheck {
	if (from === "canonized") {
		return { ok: false, reason: "canonized is terminal (append-only per Q2)" }
	}
	const rule = TRANSITIONS.find((r) => r.from === from && r.to === to)
	return rule
		? { ok: true, reason: rule.rationale }
		: { ok: false, reason: `no edge ${from} → ${to}` }
}
export type NextStatusesOptions = { readonly includeTerminal?: boolean }

export function nextStatusesFrom(
	from: WorkflowStatus,
	options: NextStatusesOptions = {},
): WorkflowStatus[] {
	const set = new Set<WorkflowStatus>()
	for (const r of TRANSITIONS) {
		if (r.from !== from) continue
		if (!(options.includeTerminal ?? false) && isTerminal(r.to)) continue
		set.add(r.to)
	}
	return [...set]
}
export function isTerminal(status: WorkflowStatus): boolean {
	return status === "approved" || status === "canonized"
}
/** BFS for a status path from `from` to `to` (revise loop helper). */
export function findPath(from: WorkflowStatus, to: WorkflowStatus): WorkflowStatus[] | null {
	const queue: WorkflowStatus[][] = [[from]]
	const seen = new Set<WorkflowStatus>([from])
	while (queue.length > 0) {
		const path = queue.shift()
		const node = path?.[path.length - 1]
		if (!path || !node) continue
		if (node === to) return path
		for (const r of TRANSITIONS) {
			if (r.from !== node || seen.has(r.to)) continue
			seen.add(r.to)
			queue.push([...path, r.to])
		}
	}
	return null
}

export { WORKFLOW_STATUSES }
