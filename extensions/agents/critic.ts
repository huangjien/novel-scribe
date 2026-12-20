import { readFileSync, writeFileSync } from "node:fs"
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import { Type } from "typebox"
import { type Language, localizedError, resolveLanguage } from "../i18n/index.ts"
import { type CriticContext, composeCriticContext } from "../novel/critic-context.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import { resolveNovelRepo } from "../state/path-resolver.ts"
import { CRITIC_TABLES, criticWikiQuery, injectWikiReferences } from "../wiki/context.ts"
import { WIKI_TABLES } from "../wiki/schema.ts"
import { parseFrontmatter, serializeFrontmatter } from "../workflow/status.ts"
import * as common from "./common.ts"
import { emitAgentStep } from "./reporting.ts"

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

export function registerCriticAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_critic"),
		parameters: Type.Object({
			chapter_id: Type.String({ description: "Chapter filename or absolute path." }),
			rubric: Type.Optional(
				Type.String({ description: "Optional per-category severity thresholds." }),
			),
			language: common.languageParam(),
		}),
		async execute(_toolCallId, rawParams, _signal, _onUpdate, ctx) {
			const params = rawParams as { chapter_id: string; rubric?: string; language?: Language }
			const model = common.requireAgentModel(ctx, "delegate_to_critic")
			const context = composeCriticContext({ chapterPath: params.chapter_id, cwd: ctx.cwd })
			const lang = resolveLanguage(ctx, { flag: params.language, chapterPath: params.chapter_id })
			const wiki = await injectWikiReferences(
				ctx,
				criticWikiQuery({ plan: context.plan, pov: context.pov }),
				{ tables: CRITIC_TABLES, language: lang },
			)
			const payload = { ...context, ...wiki }
			const userMessage = buildCriticUserMessage(lang, payload, wiki.wikiWarning, params.rubric)
			const text = await common.completeAgentText(ctx, model, "critic", lang, userMessage)
			const review = parseCriticYamlResponse(text, lang, params.chapter_id)
			const { frontmatter, body } = parseFrontmatter(readFileSync(context.chapterPath, "utf8"))
			const yamlFrontmatter = serializeFrontmatter({ ...frontmatter, review })
			writeFileSync(context.chapterPath, `${yamlFrontmatter}\n\n${body}`, "utf8")
			await emitCriticReview(ctx, context, review)
			const message = formatCriticMessage(context.chapterNumber, review, lang)
			return common.textResult(message, {
				chapterPath: context.chapterPath,
				review,
				language: lang,
			})
		},
	})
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
	ctx: ExtensionContext,
	context: CriticContext,
	review: CriticReview,
): Promise<void> {
	await emitAgentStep(ctx, {
		repoPath: resolveNovelRepo(ctx.cwd).path,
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
	})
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
