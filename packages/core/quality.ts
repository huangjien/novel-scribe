import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import * as yaml from "js-yaml"
import { atomicWriteTextFile } from "./fs.ts"

export const QUALITY_AXES = ["plot", "character", "prose", "pacing", "continuity"] as const
export type QualityAxis = (typeof QUALITY_AXES)[number]
export type QualityAxes = Readonly<Record<QualityAxis, number>>
export type QualityVerdict = "pass" | "revise" | "reject" | "blocked"

export interface ModelRef {
	readonly provider: string
	readonly model: string
}

export type ModelRole = "producer" | "qc" | "judge"

/** One role's models: `primary` is the first choice, `fallbacks` are tried in order. */
export interface RoleChain {
	readonly primary: ModelRef
	readonly fallbacks: readonly ModelRef[]
}

export interface ModelConfig {
	readonly schema_version: number
	/** Seconds to wait after a failed candidate before trying the next one. */
	readonly retry_wait_seconds: number
	readonly roles: Readonly<Partial<Record<ModelRole, RoleChain>>>
}

export interface QualityThresholds {
	readonly passScore: number
	readonly rejectBelow: number
	readonly minAxis: number
}

export interface QualityReport {
	readonly schema_version: number
	readonly chapter: string
	readonly rubric_version: number
	readonly producer_model: ModelRef
	readonly qc_model: ModelRef
	readonly prompt_hash: string
	readonly axes: QualityAxes
	readonly weights: QualityAxes
	readonly score: number
	readonly verdict: QualityVerdict
	readonly issues: readonly unknown[]
	readonly evidence: readonly unknown[]
	readonly created_at: string
}

export const DEFAULT_QUALITY_WEIGHTS: QualityAxes = {
	plot: 0.25,
	character: 0.25,
	prose: 0.25,
	pacing: 0.15,
	continuity: 0.1,
}

export const DEFAULT_QUALITY_THRESHOLDS: QualityThresholds = {
	passScore: 80,
	rejectBelow: 60,
	minAxis: 60,
}

export class QualityError extends Error {
	readonly code: string
	constructor(code: string, message: string) {
		super(message)
		this.name = "QualityError"
		this.code = code
	}
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null
}

function parseModelRef(value: unknown, label: string): ModelRef {
	const record = asRecord(value)
	if (!record) throw new QualityError("MODEL_CONFIG_INVALID", `${label} must be a mapping`)
	const provider = typeof record.provider === "string" ? record.provider.trim() : ""
	const model = typeof record.model === "string" ? record.model.trim() : ""
	if (!provider || !model) {
		throw new QualityError("MODEL_CONFIG_INVALID", `${label} needs provider and model`)
	}
	return { provider, model }
}

function parseRoleChain(value: unknown, label: string): RoleChain {
	if (!Array.isArray(value) || value.length === 0) {
		throw new QualityError(
			"MODEL_CONFIG_INVALID",
			`${label} must be a non-empty ordered list of {provider, model} candidates`,
		)
	}
	const primary = parseModelRef(value[0], `${label}[0]`)
	const fallbacks: ModelRef[] = []
	const seen = new Set<string>([modelKey(primary)])
	for (const [index, entry] of value.slice(1).entries()) {
		const ref = parseModelRef(entry, `${label}[${index + 1}]`)
		const key = modelKey(ref)
		if (seen.has(key)) continue
		seen.add(key)
		fallbacks.push(ref)
	}
	return { primary, fallbacks }
}

export function parseModelConfig(raw: unknown): ModelConfig {
	const record = asRecord(raw)
	if (!record) throw new QualityError("MODEL_CONFIG_INVALID", "models config must be a mapping")
	const roles = asRecord(record.roles)
	if (!roles) throw new QualityError("MODEL_CONFIG_INVALID", "models config needs roles")
	const parsed: Partial<Record<ModelRole, RoleChain>> = {}
	for (const role of ["producer", "qc", "judge"] as const) {
		if (roles[role] !== undefined) parsed[role] = parseRoleChain(roles[role], `roles.${role}`)
	}
	const retryWait = record.retry_wait_seconds
	if (
		typeof retryWait !== "undefined" &&
		(typeof retryWait !== "number" || !Number.isFinite(retryWait) || retryWait < 0)
	) {
		throw new QualityError("MODEL_CONFIG_INVALID", "retry_wait_seconds must be a number >= 0")
	}
	return {
		schema_version: typeof record.schema_version === "number" ? record.schema_version : 1,
		retry_wait_seconds: typeof retryWait === "number" ? retryWait : 0,
		roles: parsed,
	}
}

export function loadModelConfig(path: string): ModelConfig {
	const fullPath = resolve(path)
	if (!existsSync(fullPath)) {
		throw new QualityError("MODEL_CONFIG_MISSING", `model config not found: ${fullPath}`)
	}
	let raw: unknown
	try {
		raw = yaml.load(readFileSync(fullPath, "utf8"))
	} catch (error) {
		throw new QualityError(
			"MODEL_CONFIG_INVALID",
			`cannot parse ${fullPath}: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
	return parseModelConfig(raw)
}

export function findModelConfigPath(repo: string, cwd = process.cwd()): string {
	const project = join(resolve(repo), ".novel", "models.yaml")
	if (existsSync(project)) return project
	return join(resolve(cwd), "config", "models.yaml")
}

function modelKey(model: ModelRef): string {
	return `${model.provider.trim().toLowerCase()}\0${model.model.trim().toLowerCase()}`
}

export function resolveRoleChains(config: ModelConfig): { producer: RoleChain; qc: RoleChain } {
	const producer = config.roles.producer
	const qc = config.roles.qc
	if (!producer)
		throw new QualityError("MODEL_ROLE_MISSING", "models config is missing roles.producer")
	if (!qc) throw new QualityError("MODEL_ROLE_MISSING", "models config is missing roles.qc")
	if (modelKey(producer.primary) === modelKey(qc.primary)) {
		throw new QualityError(
			"QC_SAME_MODEL",
			`producer and qc must use different primary models (both resolve to ${producer.primary.provider}/${producer.primary.model})`,
		)
	}
	// The qc chain never contains a producer candidate, so no failover
	// combination can pair the chapter's producer with itself for QC.
	const producerKeys = new Set([producer.primary, ...producer.fallbacks].map(modelKey))
	if (producerKeys.has(modelKey(qc.primary))) {
		throw new QualityError(
			"QC_SAME_MODEL",
			`qc primary ${qc.primary.provider}/${qc.primary.model} also appears in the producer chain; pick a non-overlapping qc model`,
		)
	}
	const qcFallbacks = qc.fallbacks.filter((ref) => !producerKeys.has(modelKey(ref)))
	return { producer, qc: { primary: qc.primary, fallbacks: qcFallbacks } }
}

function validateAxis(value: unknown, axis: QualityAxis): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
		throw new QualityError("QUALITY_AXIS_INVALID", `${axis} must be a number in [0, 100]`)
	}
	return value
}

function normalizeAxes(
	input: Record<string, unknown>,
	keys: readonly QualityAxis[],
	label: string,
): QualityAxes {
	const result: Record<string, number> = {}
	for (const axis of keys) {
		result[axis] = validateAxis(input[axis], axis)
	}
	const total = Object.values(result).reduce((sum, value) => sum + value, 0)
	if (label === "weights" && Math.abs(total - 1) > 0.0001) {
		throw new QualityError("QUALITY_WEIGHTS_INVALID", "weights must sum to 1")
	}
	return result as QualityAxes
}

export function scoreQuality(
	axesInput: QualityAxes,
	options: {
		readonly weights?: QualityAxes
		readonly thresholds?: QualityThresholds
	} = {},
): { readonly score: number; readonly verdict: Exclude<QualityVerdict, "blocked"> } {
	const axes = normalizeAxes(axesInput, QUALITY_AXES, "axes")
	const weights = normalizeAxes(options.weights ?? DEFAULT_QUALITY_WEIGHTS, QUALITY_AXES, "weights")
	const thresholds = options.thresholds ?? DEFAULT_QUALITY_THRESHOLDS
	const score = Number(
		QUALITY_AXES.reduce((sum, axis) => sum + axes[axis] * weights[axis], 0).toFixed(2),
	)
	const minAxis = Math.min(...QUALITY_AXES.map((axis) => axes[axis]))
	let verdict: "pass" | "revise" | "reject" = "revise"
	if (score >= thresholds.passScore && minAxis >= thresholds.minAxis) verdict = "pass"
	else if (score < thresholds.rejectBelow) verdict = "reject"
	return { score, verdict }
}

export function buildQualityReport(input: {
	readonly chapter: string
	readonly producerModel: ModelRef
	readonly qcModel: ModelRef
	readonly axes: QualityAxes
	readonly issues?: readonly unknown[]
	readonly evidence?: readonly unknown[]
	readonly promptHash?: string
	readonly weights?: QualityAxes
	readonly thresholds?: QualityThresholds
	readonly now?: Date
}): QualityReport {
	if (modelKey(input.producerModel) === modelKey(input.qcModel)) {
		throw new QualityError("QC_SAME_MODEL", "producer and qc models must differ")
	}
	const weights = input.weights ?? DEFAULT_QUALITY_WEIGHTS
	const scored = scoreQuality(input.axes, { weights, thresholds: input.thresholds })
	return {
		schema_version: 1,
		chapter: input.chapter,
		rubric_version: 1,
		producer_model: input.producerModel,
		qc_model: input.qcModel,
		prompt_hash: input.promptHash ?? "",
		axes: normalizeAxes(input.axes, QUALITY_AXES, "axes"),
		weights,
		score: scored.score,
		verdict: scored.verdict,
		issues: input.issues ?? [],
		evidence: input.evidence ?? [],
		created_at: (input.now ?? new Date()).toISOString(),
	}
}

export function qualityReportPath(repo: string, chapter: string): string {
	return join(resolve(repo), "state", "quality", `chapter-${chapter}.yaml`)
}

export function writeQualityReport(repo: string, report: QualityReport): string {
	const path = qualityReportPath(repo, report.chapter)
	atomicWriteTextFile(path, yaml.dump(report, { lineWidth: -1, noRefs: true }))
	return path
}
