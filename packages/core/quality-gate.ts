import { existsSync, readFileSync } from "node:fs"
import * as yaml from "js-yaml"
import { QualityError, type QualityReport, qualityReportPath } from "./quality.ts"

function modelKey(provider: string, model: string): string {
	return `${provider.trim().toLowerCase()}\0${model.trim().toLowerCase()}`
}

function asQualityReport(value: unknown): QualityReport | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null
	const record = value as Record<string, unknown>
	if (typeof record.chapter !== "string" || typeof record.score !== "number") return null
	if (typeof record.verdict !== "string") return null
	return record as unknown as QualityReport
}

export function readQualityReport(repo: string, chapter: string): QualityReport | null {
	const path = qualityReportPath(repo, chapter)
	if (!existsSync(path)) return null
	try {
		return asQualityReport(yaml.load(readFileSync(path, "utf8")))
	} catch {
		return null
	}
}

export function assertChapterQualityPass(repo: string, chapter: string): QualityReport {
	const report = readQualityReport(repo, chapter)
	if (!report) {
		throw new QualityError(
			"QUALITY_REPORT_MISSING",
			`chapter ${chapter} has no quality report; run novel quality ${chapter} first`,
		)
	}
	const producer = report.producer_model
	const qc = report.qc_model
	if (
		!producer ||
		!qc ||
		modelKey(producer.provider, producer.model) === modelKey(qc.provider, qc.model)
	) {
		throw new QualityError(
			"QC_SAME_MODEL",
			`chapter ${chapter} quality report lacks model separation`,
		)
	}
	if (report.verdict !== "pass") {
		throw new QualityError(
			"QUALITY_GATE_BLOCKED",
			`chapter ${chapter} quality verdict is ${report.verdict}; approval requires pass`,
		)
	}
	return report
}
