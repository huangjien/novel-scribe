import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import * as yaml from "js-yaml"
import { Type } from "typebox"
import * as i18n from "../i18n/index.ts"
import * as planContext from "../novel/plan-context.ts"
import { extractYamlBlock } from "../novel/yaml-extract.ts"
import * as plannerGate from "../stages/planner-gate.ts"
import * as wikiContext from "../wiki/context.ts"
import * as status from "../workflow/status.ts"
import * as common from "./common.ts"
import { emitAgentStep } from "./reporting.ts"

export { extractYamlBlock }

type Language = i18n.Language
const MAX_BATCH_CHAPTERS = 8
type PlannerParams = { chapter_id: string; chapters?: number; scope?: string; language?: Language }
type ToolResult = {
	content: Array<{ type: "text"; text: string }>
	details: Record<string, unknown>
}
type PlannerWiki = { wikiReferences?: unknown; wikiWarning?: string | null }
type Details = Record<string, unknown>
export function registerPlannerAgent(pi: ExtensionAPI): void {
	pi.registerTool({
		...common.toolMeta("delegate_to_planner"),
		parameters: Type.Object({
			chapter_id: Type.String({ description: "Chapter filename (e.g. 0005.md) or absolute path." }),
			chapters: Type.Optional(
				Type.Number({
					minimum: 1,
					maximum: 8,
					description: `Plan this many successive chapters in one LLM call (ADR-0009). Default 1, max ${MAX_BATCH_CHAPTERS}.`,
				}),
			),
			scope: Type.Optional(Type.String({ description: "User note: POV hint, focus, etc." })),
			language: common.languageParam(),
		}),
		async execute(_toolCallId, rawParams, _signal, _onUpdate, ctx) {
			const params = rawParams as PlannerParams
			const model = common.requireAgentModel(ctx, "delegate_to_planner")
			const lang = i18n.resolveLanguage(ctx, {
				flag: params.language,
				chapterPath: params.chapter_id,
			})
			const n = clampBatchSize(params.chapters ?? 1)
			return n === 1
				? runSinglePlanner(ctx, model, params, lang)
				: runBatchPlanner(ctx, model, params, lang, n)
		},
	})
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
	if (yamlBody === null) i18n.localizedError(lang, "editor_no_yaml_plan", "delegate_to_planner")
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
	if (!wikiContext.validateTemplateRefs(plan as Record<string, unknown>).valid) {
		i18n.localizedError(lang, "plan_missing_template_refs", "delegate_to_planner")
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
	ctx: ExtensionContext,
	model: common.AgentModel,
	params: PlannerParams,
	lang: Language,
): Promise<ToolResult> {
	const request = planContext.composePlanRequest({ chapterPath: params.chapter_id, cwd: ctx.cwd })
	const chapterNumber =
		request.chapterNumber ?? plannerGate.extractChapterNumberFromPath(request.chapterPath)
	const beatsExist = existsSync(join(request.novelRepo, "story", "beats"))
	if (beatsExist && chapterNumber === null) {
		i18n.localizedError(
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
	const wiki = await wikiContext.injectWikiReferences(
		ctx,
		wikiContext.plannerWikiQuery({
			activeStoryLines: request.activeStoryLines,
			characterProfiles: request.characterProfiles,
			existingPlan: request.existingPlan,
		}),
		{ tables: wikiContext.PLANNER_TABLES, language: lang },
	)
	const userMessage = buildPlannerUserMessage(
		{ ...request, wikiReferences: wiki.wikiReferences, wikiWarning: wiki.wikiWarning, beatSheet },
		params.scope,
		lang,
	)
	const plan = parsePlannerPlan(
		await common.completeAgentText(ctx, model, "planner", lang, userMessage),
		lang,
	)
	persistPlannerPlan(request.chapterPath, plan)
	await emitAgentStep(ctx, {
		repoPath: request.novelRepo,
		step: "plan",
		status: "ok",
		summary: `Plan written for chapter ${request.chapterNumber ?? "?"}`,
		artifacts: [{ path: request.chapterPath, kind: "markdown" }],
		sections: [{ heading: "Plan", body: JSON.stringify(plan, null, 2).slice(0, 2000) }],
		nextActions: ["delegate_to_writer"],
	})
	const statusLabel = i18n.statusDisplay(lang, "planned")
	const planMsg =
		lang === "zh"
			? `已为第 ${request.chapterNumber ?? "?"} 章（${request.chapterPath}）写入计划。状态 → ${statusLabel}。`
			: `Plan written for chapter ${request.chapterNumber ?? "?"} at ${request.chapterPath}. Status → ${statusLabel}.`
	return common.textResult(planMsg, { chapterPath: request.chapterPath, plan, language: lang })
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
				i18n.localizedError(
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
	ctx: ExtensionContext,
	model: common.AgentModel,
	params: PlannerParams,
	lang: Language,
	n: number,
): Promise<ToolResult> {
	const batchPaths = resolveBatchChapterPaths(ctx.cwd, params.chapter_id, n)
	if (batchPaths.length === 0) i18n.localizedError(lang, "plan_no_chapters_to_plan")
	const batch = planContext.composeBatchPlanRequest({ chapterPaths: batchPaths, cwd: ctx.cwd })
	enforceBatchUpstreamGate(batchPaths, batch.novelRepo, lang)
	const wiki = await wikiContext.injectWikiReferences(
		ctx,
		wikiContext.plannerWikiQuery({
			activeStoryLines: batch.activeStoryLines,
			characterProfiles: batch.characterProfiles,
			existingPlan: batch.chapters[0]?.existingPlan ?? null,
		}),
		{ tables: wikiContext.PLANNER_TABLES, language: lang },
	)
	const userMessage = buildBatchPlannerUserMessage(
		{ ...batch, wikiReferences: wiki.wikiReferences, wikiWarning: wiki.wikiWarning },
		params.scope,
		lang,
	)
	const blocks = parseBatchPlannerPlans(
		await common.completeAgentText(ctx, model, "planner", lang, userMessage),
	)
	const persisted: string[] = []
	const failed: Array<{ chapterPath: string; reason: string }> = []
	blocks.slice(0, batchPaths.length).forEach((block, i) => {
		const path = batchPaths[i]
		if (!block || !path) return
		const check = wikiContext.validateTemplateRefs(block)
		if (!check.valid) {
			failed.push({ chapterPath: path, reason: check.reason })
			return
		}
		persistPlannerPlan(path, block)
		persisted.push(path)
	})
	const details: Details = { chapterPaths: batchPaths, persisted, failed, language: lang }
	if (failed.length > 0) details.warning = i18n.errorMessage(lang, "plan_block_validation_failed")
	await emitAgentStep(ctx, {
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
	})
	const failZh = failed.length > 0 ? `，${failed.length} 个验证失败` : ""
	const failEn = failed.length > 0 ? `, ${failed.length} failed validation` : ""
	const statusLabel = i18n.statusDisplay(lang, "planned")
	const text =
		lang === "zh"
			? `已写入 ${persisted.length} 个计划${failZh}。状态 → ${statusLabel}。`
			: `Wrote ${persisted.length} plan(s)${failEn}. Status → ${statusLabel}.`
	return common.textResult(text, details)
}
