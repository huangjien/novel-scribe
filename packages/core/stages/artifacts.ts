/**
 * Shared artifact gate helper for upstream stages. Per design §4.0 /
 * ADR-0014 Q41.
 *
 * Every authored artifact is written as `<final>.draft`, opened in the
 * editor gate, then promoted on approval or deleted on rollback.
 */

import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { type ApprovalOutcome, openApprovalGate } from "../editor/gate.ts"
import type { EditorInjection } from "../editor/open.ts"

export interface DraftArtifact {
	readonly draftPath: string
	readonly finalPath: string
	readonly content: string
}

export interface StageArtifactResult {
	readonly artifact: string
	readonly outcome: ApprovalOutcome
}

export async function gateArtifact(
	artifact: DraftArtifact,
	injection?: EditorInjection,
): Promise<{ result: StageArtifactResult; wasRolledBack: boolean }> {
	mkdirSync(dirname(artifact.draftPath), { recursive: true })
	writeFileSync(artifact.draftPath, artifact.content, "utf8")
	const gate = await openApprovalGate({
		filePath: artifact.draftPath,
		...(injection ? { injection } : {}),
	})
	const finalArtifact = resolve(artifact.finalPath)
	if (gate.outcome === "rolled-back") {
		rmSync(artifact.draftPath, { force: true })
		return {
			result: { artifact: finalArtifact, outcome: gate.outcome },
			wasRolledBack: true,
		}
	}
	renameSync(artifact.draftPath, artifact.finalPath)
	return {
		result: { artifact: finalArtifact, outcome: gate.outcome },
		wasRolledBack: false,
	}
}
