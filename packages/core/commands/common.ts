import { basename } from "node:path"
import type { Language } from "../i18n/index.ts"
import type { StepArtifact, StepResult } from "../render.ts"
import type { StageArtifactResult } from "../stages/artifacts.ts"

export const STAGE_LABELS: Record<string, { readonly en: string; readonly zh: string }> = {
	bible: { en: "Bible", zh: "圣经" },
	outline: { en: "Outline", zh: "大纲" },
	beats: { en: "Beats", zh: "拍表" },
	choices: { en: "Choices", zh: "选择" },
}

export function tokenizeArgs(input: string): string[] {
	const tokens: string[] = []
	let current = ""
	let quote: '"' | "'" | null = null
	let started = false
	for (const ch of input) {
		if (quote) {
			if (ch === quote) quote = null
			else current += ch
			continue
		}
		if (ch === '"' || ch === "'") {
			quote = ch
			started = true
		} else if (/\s/.test(ch)) {
			if (started) {
				tokens.push(current)
				current = ""
				started = false
			}
		} else {
			current += ch
			started = true
		}
	}
	if (started) tokens.push(current)
	return tokens
}

export function readLangFlag(tokens: readonly string[]): Language | undefined {
	for (const token of tokens) {
		if (!token.startsWith("--lang=")) continue
		const value = token.slice("--lang=".length)
		if (value === "en" || value === "zh") return value
	}
	return undefined
}

export function readOptionValue(
	tokens: readonly string[],
	index: number,
	flag: string,
): { value: string; consumed: number } | null {
	const token = tokens[index] ?? ""
	if (token === flag) {
		const next = tokens[index + 1]
		if (next === undefined || next.startsWith("--")) return null
		return { value: next, consumed: 1 }
	}
	const prefix = `${flag}=`
	if (!token.startsWith(prefix)) return null
	return { value: token.slice(prefix.length), consumed: 0 }
}

export function splitList(value: string): string[] {
	return value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0)
}

export function artifactsToStepArtifacts(
	artifacts: readonly StageArtifactResult[],
): readonly StepArtifact[] {
	return artifacts.map((artifact) => ({
		path: artifact.artifact,
		kind: artifact.artifact.endsWith(".yaml")
			? "yaml"
			: artifact.artifact.endsWith(".md")
				? "markdown"
				: "text",
	}))
}

export function makeStepResult(input: {
	readonly step: string
	readonly repoPath: string
	readonly status: "ok" | "failed" | "waiting_for_author"
	readonly summary: string
	readonly artifacts: readonly StepArtifact[]
	readonly sections: readonly { readonly heading: string; readonly body: string }[]
	readonly warnings?: readonly string[]
	readonly nextActions?: readonly string[]
}): StepResult {
	return {
		schema_version: 1,
		run_id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		step: input.step,
		project: basename(input.repoPath),
		status: input.status,
		summary: input.summary,
		inputs: {},
		artifacts: input.artifacts,
		sections: input.sections,
		warnings: input.warnings ?? [],
		next_actions: input.nextActions ?? [],
		generated_at: new Date().toISOString(),
	}
}
