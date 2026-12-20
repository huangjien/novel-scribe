import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { type AgentStepReport, emitAgentStepReport } from "../../packages/core/agents/reporting.ts"

export type { AgentStepReport }

export async function emitAgentStep(ctx: ExtensionContext, report: AgentStepReport): Promise<void> {
	await emitAgentStepReport(report, {
		notify: (message, level) => ctx.ui.notify(message, level),
	})
}
