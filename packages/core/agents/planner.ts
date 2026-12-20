import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import * as yaml from "js-yaml"
import { errorMessage, type Language, localizedError, statusDisplay } from "../i18n/index.ts"
import { loadAgentPrompt } from "../i18n/prompts.ts"
import * as planContext from "../novel/plan-context.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import * as plannerGate from "../stages/planner-gate.ts"
import {
	type InjectWikiOptions,
	PLANNER_TABLES,
	plannerWikiQuery,
	type WikiInjection,
} from "../wiki/context.ts"
import { validateTemplateRefs } from "../wiki/template-refs.ts"
import * as status from "../workflow/status.ts"
import { emitAgentStepReport } from "./reporting.ts"

export { extractYamlBlock }

const MAX_BATCH_CHAPTERS = 8
type PlannerWiki = { wikiReferences?: unknown; wikiWarning?: string | null }
type Details = Record<string, unknown>

export interface PlannerAgentDeps {
	readonly cwd: string
	readonly complete: (
		systemPrompt: string,
		userMessage: string,
		signal?: AbortSignal,
	) => Promise<string>
	readonly injectWiki: (query: string, options: InjectWikiOptions) => Promise<WikiInjection>
	readonly notify?: (message: string, level?: "info" | "warning" | "error") => void
}

export interface PlannerAgentOptions {
	readonly chapterId: string
	readonly chapters?: number
	readonly scope?: string
	readonly language: Language
	readonly signal?: AbortSignal
}

export interface PlannerAgentResult {
	readonly text: string
	readonly details: Details
}

export async function runPlannerAgent(
	deps: PlannerAgentDeps,
	options: PlannerAgentOptions,
): Promise<PlannerAgentResult> {
	const n = clampBatchSize(options.chapters ?? 1)
	return n === 1 ? runSinglePlanner(deps, options) : runBatchPlanner(deps, options, n)
}

function composePromptMessage(
	lang: Language,
	title: string,
	payload: string,
	wiki: PlannerWiki,
	scope: string | undefined,
	closing: string,
): string {
	return `Working language: ${lang}\n${title}\n\`\`\`\n${payload}\n\`\`\`\n${wiki.wikiWarning ? `\nWarning: ${wiki.wikiWarning}` : ""}\n${scope ? `\nUser note: ${scope}\n` : ""}\n${closing}`
}

function buildPlannerUserMessage(
	request: planContext.PlanRequest & PlannerWiki & { beatSheet?: string | null },
	scope: string | undefined,
	lang: Language,
): string {
	const payload = JSON.stringify(
		{ ...request, wikiWarning: undefined, beatSheet: request.beatSheet ?? null },
		null,
		2,
	)
	const closing =
		lang === "zh"
			? "请仅以 ```yaml 围栏的 YAML 计划块返回。计划必须包含 template_refs（或 template_refs_exempt + 理由）。"
			: "Return ONLY a YAML plan block between ```yaml fences. The plan MUST include template_refs (or template_refs_exempt + rationale)."
	return composePromptMessage(lang, "Plan request:", payload, request, scope, closing)
}

function parsePlannerPlan(llmOutput: string, lang: Language): Record<string, unknown> {
	const yamlBody = extractYamlBlock(llmOutput)
	if (yamlBody === null) localizedError(lang, "editor_no_yaml_plan", "delegate_to_planner")
	let parsed: unknown
	try {
		parsed = yaml.load(yamlBody)
	} catch (err) {
		throw new Error(`delegate_to_planner: YAML parse error: ${(err as Error).message}`)
	}
	if (typeof parsed !== "object" || parsed === null) {
		throw new Error("delegate_to_planner: parsed YAML is not an object (expected { plan: {...} }).")
	}
	const plan = (parsed as { plan?: unknown }).plan ?? parsed
	if (typeof plan !== "object" || plan === null) {
		throw new Error("delegate_to_planner: parsed plan is not an object.")
	}
	if (!validateTemplateRefs(plan as Record<string, unknown>).valid) {
		localizedError(lang, "plan_missing_template_refs", "delegate_to_planner")
	}
	return plan as Record<string, unknown>
}

function persistPlannerPlan(chapterPath: string, plan: Record<string, unknown>): void {
	const { frontmatter, body } = status.parseFrontmatter(readFileSync(chapterPath, "utf8"))
	const updated: status.ChapterFrontmatter = { ...frontmatter, plan }
	writeFileSync(chapterPath, `${status.serializeFrontmatter(updated)}\n\n${body}`, "utf8")
	status.applyStatus(chapterPath, "planned")
}

function clampBatchSize(n: number): number {
	if (!Number.isFinite(n)) return 1
	return Math.min(MAX_BATCH_CHAPTERS, Math.max(1, Math.floor(n)))
}

function resolveBatchChapterPaths(cwd: string, anchor: string, n: number): readonly string[] {
	const novelRepo = existsSync(join(cwd, ".pi", "settings.json")) ? cwd : null
	if (!novelRepo) return []
	const chaptersDir = join(novelRepo, "chapters")
	if (!existsSync(chaptersDir)) return []
	const anchorAbs = anchor.startsWith("/") ? anchor : join(novelRepo, "chapters", anchor)
	const allFiles = readdirSync(chaptersDir)
		.filter((file) => file.endsWith(".md"))
		.sort()
	const anchorName = existsSync(anchorAbs) ? anchorAbs.slice(chaptersDir.length + 1) : ""
	const start = Math.max(0, allFiles.indexOf(anchorName))
	const writable: string[] = []
	for (const fileName of allFiles.slice(start)) {
		if (writable.length >= n) break
		const fullPath = join(chaptersDir, fileName)
		const { frontmatter } = status.parseFrontmatter(readFileSync(fullPath, "utf8"))
		if (!["approved", "canonized"].includes(frontmatter.status ?? "")) writable.push(fullPath)
	}
	return writable
}

function buildBatchPlannerUserMessage(
	batch: planContext.BatchPlanRequest & PlannerWiki,
	scope: string | undefined,
	lang: Language,
): string {
	const payload = JSON.stringify(
		{
			...batch,
			chapterCount: batch.chapters.length,
			chapters: batch.chapters.map((chapter) => {
				const number = plannerGate.extractChapterNumberFromPath(chapter.chapterPath)
				const beatSheet =
					number === null ? null : plannerGate.readBeatSheetExcerpt(batch.novelRepo, number)
				return { ...chapter, beatSheet }
			}),
			wikiWarning: undefined,
		},
		null,
		2,
	)
	const closing =
		lang === "zh"
			? `请以 \`\`\`yaml 围栏的 YAML 块返回，包含全部 ${batch.chapters.length} 个计划，形式为 chapters: [{plan...}, {plan...}, ...]。每个 plan 都必须包含 template_refs（或 template_refs_exempt + 理由）。`
			: `Return ONLY a YAML block between \`\`\`yaml fences with all ${batch.chapters.length} plans as chapters: [{plan...}, {plan...}, ...]. Each plan MUST include template_refs (or template_refs_exempt + rationale).`
	const title = `Batch plan request (${batch.chapters.length} chapters):`
	return composePromptMessage(lang, title, payload, batch, scope, closing)
}

function parseBatchPlannerPlans(llmOutput: string): Array<Record<string, unknown> | null> {
	const yamlBody = extractYamlBlock(llmOutput)
	if (yamlBody === null) return []
	let parsed: unknown
	try {
		parsed = yaml.load(yamlBody)
	} catch {
		return []
	}
	if (typeof parsed !== "object" || parsed === null) return []
	const obj = parsed as { chapters?: unknown; plan?: unknown }
	if (Array.isArray(obj.chapters)) {
		return obj.chapters.map((raw) =>
			typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null,
		)
	}
	return typeof obj.plan === "object" && obj.plan !== null
		? [obj.plan as Record<string, unknown>]
		: []
}

async function runSinglePlanner(
	deps: PlannerAgentDeps,
	options: PlannerAgentOptions,
): Promise<PlannerAgentResult> {
	const lang = options.language
	const request = planContext.composePlanRequest({ chapterPath: options.chapterId, cwd: deps.cwd })
	const chapterNumber =
		request.chapterNumber ?? plannerGate.extractChapterNumberFromPath(request.chapterPath)
	const beatsExist = existsSync(join(request.novelRepo, "story", "beats"))
	if (beatsExist && chapterNumber === null) {
		localizedError(
			lang,
			"planner_upstream_gate",
			`cannot determine chapter number for ${request.chapterPath}`,
		)
	}
	plannerGate.enforcePlannerUpstreamGate({
		novelRepo: request.novelRepo,
		chapterNumbers: chapterNumber === null ? [] : [chapterNumber],
		requireOutline: false,
		lang,
	})
	const beatSheet =
		chapterNumber === null
			? null
			: plannerGate.readBeatSheetExcerpt(request.novelRepo, chapterNumber)
	const wiki = await deps.injectWiki(
		plannerWikiQuery({
			activeStoryLines: request.activeStoryLines,
			characterProfiles: request.characterProfiles,
			existingPlan: request.existingPlan,
		}),
		{ tables: PLANNER_TABLES, language: lang },
	)
	const userMessage = buildPlannerUserMessage(
		{ ...request, wikiReferences: wiki.wikiReferences, wikiWarning: wiki.wikiWarning, beatSheet },
		options.scope,
		lang,
	)
	const plan = parsePlannerPlan(
		await deps.complete(loadAgentPrompt("planner", lang), userMessage, options.signal),
		lang,
	)
	persistPlannerPlan(request.chapterPath, plan)
	await emitAgentStepReport(
		{
			repoPath: request.novelRepo,
			step: "plan",
			status: "ok",
			summary: `Plan written for chapter ${request.chapterNumber ?? "?"}`,
			artifacts: [{ path: request.chapterPath, kind: "markdown" }],
			sections: [{ heading: "Plan", body: JSON.stringify(plan, null, 2).slice(0, 2000) }],
			nextActions: ["delegate_to_writer"],
		},
		{ notify: deps.notify },
	)
	const statusLabel = statusDisplay(lang, "planned")
	const planMsg =
		lang === "zh"
			? `已为第 ${request.chapterNumber ?? "?"} 章（${request.chapterPath}）写入计划。状态 → ${statusLabel}。`
			: `Plan written for chapter ${request.chapterNumber ?? "?"} at ${request.chapterPath}. Status → ${statusLabel}.`
	return { text: planMsg, details: { chapterPath: request.chapterPath, plan, language: lang } }
}

function enforceBatchUpstreamGate(
	batchPaths: readonly string[],
	novelRepo: string,
	lang: Language,
): void {
	const beatsExists = existsSync(join(novelRepo, "story", "beats"))
	const chapterNumbers: number[] = []
	for (const chapterPath of batchPaths) {
		const number = plannerGate.extractChapterNumberFromPath(chapterPath)
		if (number === null) {
			if (beatsExists) {
				localizedError(
					lang,
					"planner_upstream_gate",
					`cannot determine chapter number for ${chapterPath}`,
				)
			}
			continue
		}
		chapterNumbers.push(number)
	}
	plannerGate.enforcePlannerUpstreamGate({
		novelRepo,
		chapterNumbers,
		requireOutline: true,
		lang,
	})
}

async function runBatchPlanner(
	deps: PlannerAgentDeps,
	options: PlannerAgentOptions,
	n: number,
): Promise<PlannerAgentResult> {
	const lang = options.language
	const batchPaths = resolveBatchChapterPaths(deps.cwd, options.chapterId, n)
	if (batchPaths.length === 0) localizedError(lang, "plan_no_chapters_to_plan")
	const batch = planContext.composeBatchPlanRequest({ chapterPaths: batchPaths, cwd: deps.cwd })
	enforceBatchUpstreamGate(batchPaths, batch.novelRepo, lang)
	const wiki = await deps.injectWiki(
		plannerWikiQuery({
			activeStoryLines: batch.activeStoryLines,
			characterProfiles: batch.characterProfiles,
			existingPlan: batch.chapters[0]?.existingPlan ?? null,
		}),
		{ tables: PLANNER_TABLES, language: lang },
	)
	const userMessage = buildBatchPlannerUserMessage(
		{ ...batch, wikiReferences: wiki.wikiReferences, wikiWarning: wiki.wikiWarning },
		options.scope,
		lang,
	)
	const blocks = parseBatchPlannerPlans(
		await deps.complete(loadAgentPrompt("planner", lang), userMessage, options.signal),
	)
	const persisted: string[] = []
	const failed: Array<{ chapterPath: string; reason: string }> = []
	blocks.slice(0, batchPaths.length).forEach((block, i) => {
		const path = batchPaths[i]
		if (!block || !path) return
		const check = validateTemplateRefs(block)
		if (!check.valid) {
			failed.push({ chapterPath: path, reason: check.reason })
			return
		}
		persistPlannerPlan(path, block)
		persisted.push(path)
	})
	const details: Details = { chapterPaths: batchPaths, persisted, failed, language: lang }
	if (failed.length > 0) details.warning = errorMessage(lang, "plan_block_validation_failed")
	await emitAgentStepReport(
		{
			repoPath: batch.novelRepo,
			step: "plan",
			status: failed.length > 0 ? "waiting_for_author" : "ok",
			summary: `Batch plan: ${persisted.length} written, ${failed.length} failed`,
			artifacts: persisted.map((path) => ({ path, kind: "markdown" as const })),
			sections: [
				{ heading: "Persisted", body: persisted.join("\n") || "(none)" },
				{
					heading: "Failed",
					body: failed.map((item) => `${item.chapterPath}: ${item.reason}`).join("\n") || "(none)",
				},
			],
			nextActions: ["delegate_to_writer"],
		},
		{ notify: deps.notify },
	)
	const failZh = failed.length > 0 ? `，${failed.length} 个验证失败` : ""
	const failEn = failed.length > 0 ? `, ${failed.length} failed validation` : ""
	const statusLabel = statusDisplay(lang, "planned")
	const text =
		lang === "zh"
			? `已写入 ${persisted.length} 个计划${failZh}。状态 → ${statusLabel}。`
			: `Wrote ${persisted.length} plan(s)${failEn}. Status → ${statusLabel}.`
	return { text, details }
}
