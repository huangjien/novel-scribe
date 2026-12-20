/** LLM Wiki — LLM rerank (ADR-0006 §4 step 2). */

import type { Model } from "@earendil-works/pi-ai"
import type { ModelRegistry } from "@earendil-works/pi-coding-agent"
import type { RerankLLMResponse, WikiCandidate, WikiPick } from "./schema.ts"

const SYSTEM_PROMPT = `You are a curator selecting reference templates for a long-form novel writing assistant.\n\nGiven a query (a chapter plan, character concept, or scene intent) and a list of FTS5 candidates from a template library, pick the top N templates most thematically aligned with the query.\n\nOutput JSON only, with this exact shape:\n{\n  "picks": [\n    { "table": "<story_lines|character_templates|scene_templates|writing_patterns|prompts>", "id": "<exact candidate id>", "rationale": "<one sentence>" }\n  ]\n}\n\nRules:\n- Pick exactly the requested number of items (or fewer if there are not enough good candidates).\n- Use only candidate ids from the input.\n- Do not invent ids.\n- Rationale must be one sentence in English; mention what makes the template a strong match.\n- Output JSON only, no prose, no markdown fences.`

export function buildRerankPrompt(
	query: string,
	candidates: readonly WikiCandidate[],
	topN: number,
): string {
	const lines: string[] = [
		`Query: ${query}`,
		`Pick the top ${topN} most thematically aligned templates from these candidates:`,
		"",
	]
	for (const c of candidates) {
		lines.push(
			`- [${c.table}] id=${c.id} title=${JSON.stringify(c.title)} language=${c.language || "?"}`,
			`    summary: ${c.summary.slice(0, 200)}`,
			`    snippet: ${c.snippet.slice(0, 200)}`,
			`    bm25: ${c.bm25.toFixed(3)}`,
		)
	}
	return lines.join("\n")
}

function stripFence(raw: string): string {
	const trimmed = raw.trim()
	return /^```(?:json)?\s*([\s\S]*?)```\s*$/i.exec(trimmed)?.[1]?.trim() ?? trimmed
}

function coercePick(entry: unknown, candidateIds: ReadonlySet<string>): WikiPick | null {
	if (typeof entry !== "object" || entry === null) return null
	const e = entry as { table?: unknown; id?: unknown; rationale?: unknown }
	if (typeof e.table !== "string" || typeof e.id !== "string" || typeof e.rationale !== "string") {
		return null
	}
	if (!candidateIds.has(e.id)) return null
	return { table: e.table as WikiPick["table"], id: e.id, rationale: e.rationale }
}

export function parseRerankResponse(
	raw: string,
	candidateIds: ReadonlySet<string>,
	topN: number,
): readonly WikiPick[] {
	let parsed: unknown
	try {
		parsed = JSON.parse(stripFence(raw))
	} catch {
		return []
	}
	if (typeof parsed !== "object" || parsed === null || !("picks" in parsed)) return []
	const picks = parsed.picks
	if (!Array.isArray(picks)) return []
	return picks
		.map((entry) => coercePick(entry, candidateIds))
		.filter((pick): pick is WikiPick => pick !== null)
		.slice(0, topN)
}

export async function rerankWithLLM(
	registry: ModelRegistry,
	model: Model<never>,
	query: string,
	candidates: readonly WikiCandidate[],
	topN: number,
): Promise<readonly WikiPick[]> {
	if (candidates.length === 0 || topN <= 0) return []
	if (topN > candidates.length) {
		return candidates.slice(0, topN).map((c) => ({
			table: c.table,
			id: c.id,
			rationale: `bm25=${c.bm25.toFixed(3)} (only candidate available)`,
		}))
	}
	const response = await registry.complete(model, {
		systemPrompt: SYSTEM_PROMPT,
		messages: [
			{ role: "user", content: buildRerankPrompt(query, candidates, topN), timestamp: Date.now() },
		],
	})
	const candidateIds = new Set(candidates.map((c) => c.id))
	const text = response.content
		.filter((block: { type: string }) => block.type === "text")
		.map((block: { type: string; text?: string }) => block.text ?? "")
		.join("")
	return parseRerankResponse(text, candidateIds, topN)
}

export type { RerankLLMResponse }
