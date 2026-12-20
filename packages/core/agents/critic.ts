import { readFileSync, writeFileSync } from "node:fs"
import * as yaml from "js-yaml"
import { type Language, localizedError } from "../i18n/index.ts"
import { loadAgentPrompt } from "../i18n/prompts.ts"
import { type CriticContext, composeCriticContext } from "../novel/critic-context.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import {
	CRITIC_TABLES,
	criticWikiQuery,
	type InjectWikiOptions,
	type WikiInjection,
} from "../wiki/context.ts"
import { WIKI_TABLES } from "../wiki/schema.ts"
import { parseFrontmatter, serializeFrontmatter } from "../workflow/status.ts"
import { emitAgentStepReport } from "./reporting.ts"

export type CriticPatternRef = { readonly table: (typeof WIKI_TABLES)[number]; readonly id: string }
export interface CriticIssue {
	readonly category: string
	readonly severity: string
	readonly evidence: string
	readonly impact: string
	readonly recommendation: string
	readonly pattern_ref?: CriticPatternRef | null
}
export interface CriticReview {
	readonly issues: readonly CriticIssue[]
	readonly summary: string
	readonly atChapter: number | null
	readonly reviewedAt: string
}

export interface CriticAgentDeps {
	readonly cwd: string
	readonly complete: (
		systemPrompt: string,
		userMessage: string,
		signal?: AbortSignal,
	) => Promise<string>
	readonly injectWiki: (query: string, options: InjectWikiOptions) => Promise<WikiInjection>
	readonly notify?: (message: string, level?: "info" | "warning" | "error") => void
}

export interface CriticAgentOptions {
	readonly chapterId: string
	readonly rubric?: string
	readonly language: Language
	readonly signal?: AbortSignal
}

export interface CriticAgentResult {
	readonly text: string
	readonly details: Record<string, unknown>
}

export async function runCriticAgent(
	deps: CriticAgentDeps,
	options: CriticAgentOptions,
): Promise<CriticAgentResult> {
	const lang = options.language
	const context = composeCriticContext({ chapterPath: options.chapterId, cwd: deps.cwd })
	const wiki = await deps.injectWiki(criticWikiQuery({ plan: context.plan, pov: context.pov }), {
		tables: CRITIC_TABLES,
		language: lang,
	})
	const payload = { ...context, ...wiki }
	const userMessage = buildCriticUserMessage(lang, payload, wiki.wikiWarning, options.rubric)
	const text = await deps.complete(loadAgentPrompt("critic", lang), userMessage, options.signal)
	const review = parseCriticYamlResponse(text, lang, options.chapterId)
	const { frontmatter, body } = parseFrontmatter(readFileSync(context.chapterPath, "utf8"))
	const yamlFrontmatter = serializeFrontmatter({ ...frontmatter, review })
	writeFileSync(context.chapterPath, `${yamlFrontmatter}\n\n${body}`, "utf8")
	await emitCriticReview(context, review, deps.notify)
	const message = formatCriticMessage(context.chapterNumber, review, lang)
	return {
		text: message,
		details: { chapterPath: context.chapterPath, review, language: lang },
	}
}

function buildCriticUserMessage(
	lang: Language,
	payload: Record<string, unknown>,
	wikiWarning: string | null | undefined,
	rubric: string | undefined,
): string {
	const closing =
		lang === "zh"
			? "请仅以 ```yaml 围栏的 YAML 审阅块返回。"
			: "Return ONLY a YAML review block between ```yaml fences."
	const warningLine = wikiWarning ? `\nWarning: ${wikiWarning}` : ""
	const rubricLine = rubric ? `\nRubric: ${rubric}\n` : ""
	return `Working language: ${lang}\nReview request:\n\`\`\`\n${JSON.stringify(payload, null, 2)}\n\`\`\`\n${warningLine}${rubricLine}\n${closing}`
}

async function emitCriticReview(
	context: CriticContext,
	review: CriticReview,
	notify?: (message: string, level?: "info" | "warning" | "error") => void,
): Promise<void> {
	await emitAgentStepReport(
		{
			repoPath: context.novelRepo,
			step: "review",
			status: review.issues.length > 0 ? "waiting_for_author" : "ok",
			summary: `Reviewed chapter ${context.chapterNumber ?? "?"}: ${review.issues.length} issue(s)`,
			artifacts: [{ path: context.chapterPath, kind: "markdown" }],
			sections: [
				{ heading: "Summary", body: review.summary || "(none)" },
				{
					heading: "Issues",
					body:
						review.issues
							.map((issue) => `[${issue.severity}] ${issue.category}: ${issue.recommendation}`)
							.join("\n") || "(none)",
				},
			],
			nextActions: ["delegate_to_quality", "/novel approve <chapter>"],
		},
		{ notify },
	)
}

function formatCriticMessage(
	chapterNumber: number | null,
	review: CriticReview,
	lang: Language,
): string {
	const summary = review.summary || (lang === "zh" ? "（无）" : "(none)")
	return lang === "zh"
		? `已审阅第 ${chapterNumber ?? "?"} 章：${review.issues.length} 个问题。摘要：${summary}`
		: `Reviewed chapter ${chapterNumber ?? "?"}: ${review.issues.length} issue(s). Summary: ${summary}`
}

function coercePatternRef(raw: unknown): CriticPatternRef | null {
	if (typeof raw !== "object" || raw === null) return null
	const table = "table" in raw ? raw.table : undefined
	const id = "id" in raw ? raw.id : undefined
	if (typeof table !== "string" || typeof id !== "string" || id.trim().length === 0) return null
	if (!(WIKI_TABLES as readonly string[]).includes(table)) return null
	return { table: table as CriticPatternRef["table"], id }
}

function extractIssues(raw: unknown): CriticIssue[] {
	if (!Array.isArray(raw)) return []
	const issues: CriticIssue[] = []
	for (const item of raw) {
		if (typeof item !== "object" || item === null) continue
		const v = item as Partial<CriticIssue> & { pattern_ref?: unknown }
		const fields = [v.category, v.severity, v.evidence, v.impact, v.recommendation]
		if (fields.some((field) => typeof field !== "string")) continue
		const patternRef = coercePatternRef(v.pattern_ref)
		issues.push({
			category: v.category as string,
			severity: v.severity as string,
			evidence: v.evidence as string,
			impact: v.impact as string,
			recommendation: v.recommendation as string,
			...(patternRef ? { pattern_ref: patternRef } : {}),
		})
	}
	return issues
}

function parseCriticYamlResponse(text: string, lang: Language, chapterId: string): CriticReview {
	const yamlBody = extractYamlBlock(text)
	if (yamlBody === null) localizedError(lang, "editor_no_yaml_review", "delegate_to_critic")
	let parsed: unknown
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		throw new Error(
			`delegate_to_critic (${chapterId}): YAML parse error: ${(err as Error).message}`,
		)
	}
	if (typeof parsed !== "object" || parsed === null) {
		throw new Error("delegate_to_critic: parsed YAML is not an object.")
	}
	const obj = parsed as { issues?: unknown; summary?: unknown }
	const issues = extractIssues(obj.issues)
	const summary = typeof obj.summary === "string" ? obj.summary : ""
	return { issues, summary, atChapter: null, reviewedAt: new Date().toISOString() }
}
