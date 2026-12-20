import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
	buildQualityReport,
	type ModelConfig,
	type ModelRef,
	type QualityAxes,
	QualityError,
	type QualityReport,
	resolveRolePair,
	writeQualityReport,
} from "./quality.ts"
import { rebuildProjectStatus } from "./status.ts"

export interface QualityCallRequest {
	readonly role: "qc"
	readonly producerModel: ModelRef
	readonly qcModel: ModelRef
	readonly chapter: string
	readonly content: string
}

export interface QualityCallResult {
	readonly axes: unknown
	readonly issues?: readonly unknown[]
	readonly evidence?: readonly unknown[]
	readonly promptHash?: string
}

export type QualityCaller = (request: QualityCallRequest) => Promise<QualityCallResult>

export async function evaluateChapterQuality(input: {
	readonly repo: string
	readonly chapter: string
	readonly config: ModelConfig
	readonly callQc: QualityCaller
	readonly now?: Date
}): Promise<{ readonly report: QualityReport; readonly reportPath: string }> {
	const pair = resolveRolePair(input.config)
	if (!/^\d{4}$/.test(input.chapter)) {
		throw new QualityError("CHAPTER_ID_INVALID", `chapter must be a 4-digit id: ${input.chapter}`)
	}
	const chapterPath = join(resolve(input.repo), "chapters", `${input.chapter}.md`)
	if (!existsSync(chapterPath)) {
		throw new QualityError("CHAPTER_MISSING", `chapter not found: ${chapterPath}`)
	}
	const content = readFileSync(chapterPath, "utf8")
	const response = await input.callQc({
		role: "qc",
		producerModel: pair.producer,
		qcModel: pair.qc,
		chapter: input.chapter,
		content,
	})
	const report = buildQualityReport({
		chapter: input.chapter,
		producerModel: pair.producer,
		qcModel: pair.qc,
		axes: response.axes as QualityAxes,
		issues: response.issues ?? [],
		evidence: response.evidence ?? [],
		promptHash: response.promptHash ?? "",
		now: input.now,
	})
	const reportPath = writeQualityReport(input.repo, report)
	rebuildProjectStatus(input.repo, { now: input.now })
	return { report, reportPath }
}
