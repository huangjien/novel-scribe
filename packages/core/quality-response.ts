import { createHash } from "node:crypto"
import * as yaml from "js-yaml"
import { extractYamlBlock } from "./novel/yaml-extract.ts"
import type { QualityAxes } from "./quality.ts"

export interface QualityCallResult {
	readonly axes: unknown
	readonly issues?: readonly unknown[]
	readonly evidence?: readonly unknown[]
	readonly promptHash?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null
}

export function qualityPromptHash(system: string, user: string): string {
	return `sha256:${createHash("sha256").update(system).update(user, "utf8").digest("hex")}`
}

export function parseQualityResponse(
	text: string,
	lang: string,
	system: string,
	user: string,
): QualityCallResult {
	const yamlBody = extractYamlBlock(text)
	if (yamlBody === null) {
		throw new Error(`QC model (${lang}) did not return a YAML block`)
	}
	let parsed: unknown
	try {
		parsed = yaml.load(yamlBody)
	} catch (error) {
		throw new Error(
			`QC YAML parse failed (${lang}): ${error instanceof Error ? error.message : String(error)}`,
		)
	}
	const record = asRecord(parsed)
	const axes = asRecord(record?.axes)
	if (!record || !axes) {
		throw new Error(`QC YAML (${lang}) must contain an axes mapping`)
	}
	return {
		axes: axes as unknown as QualityAxes,
		issues: Array.isArray(record.issues) ? record.issues : [],
		evidence: Array.isArray(record.evidence) ? record.evidence : [],
		promptHash: qualityPromptHash(system, user),
	}
}
