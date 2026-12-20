import { basename } from "node:path"
import { openInBrowser } from "../browser.ts"
import { type StepArtifact, type StepSection, writeStepOutput } from "../render.ts"
import { rebuildProjectStatus } from "../status.ts"

export interface AgentStepReport {
	readonly repoPath: string
	readonly step: string
	readonly status: "ok" | "failed" | "waiting_for_author"
	readonly summary: string
	readonly artifacts: readonly StepArtifact[]
	readonly sections: readonly StepSection[]
	readonly quality?: unknown
	readonly warnings?: readonly string[]
	readonly nextActions?: readonly string[]
}

export interface AgentReportOptions {
	readonly notify?: (message: string, level?: "info" | "warning" | "error") => void
	readonly openBrowser?: (path: string) => void | Promise<void>
}

export async function emitAgentStepReport(
	report: AgentStepReport,
	options: AgentReportOptions = {},
): Promise<{ htmlPath?: string }> {
	const notify = options.notify ?? (() => {})
	try {
		rebuildProjectStatus(report.repoPath)
	} catch (error) {
		notify(
			`status refresh failed: ${error instanceof Error ? error.message : String(error)}`,
			"warning",
		)
	}
	try {
		const output = await writeStepOutput(
			report.repoPath,
			{
				schema_version: 1,
				run_id: `run-${report.step}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				step: report.step,
				project: basename(report.repoPath),
				status: report.status,
				summary: report.summary,
				inputs: {},
				artifacts: report.artifacts,
				sections: report.sections,
				...(report.quality !== undefined ? { quality: report.quality } : {}),
				warnings: report.warnings ?? [],
				next_actions: report.nextActions ?? [],
				generated_at: new Date().toISOString(),
			},
			{ openBrowser: options.openBrowser ?? openInBrowser },
		)
		notify(`HTML: ${output.html_path}`, "info")
		return { htmlPath: output.html_path }
	} catch (error) {
		notify(
			`HTML output failed: ${error instanceof Error ? error.message : String(error)}`,
			"warning",
		)
		return {}
	}
}
