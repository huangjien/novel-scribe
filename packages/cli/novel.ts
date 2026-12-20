import { existsSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import type { StageArtifactResult } from "../../extensions/stages/artifacts.ts"
import { runNovelBeats } from "../../extensions/stages/beats.ts"
import { type BibleStageName, runNovelBible } from "../../extensions/stages/bible.ts"
import { runNovelChoices } from "../../extensions/stages/choices.ts"
import type { ChoiceStage } from "../../extensions/stages/choices-corpus.ts"
import { runNovelOutline } from "../../extensions/stages/outline.ts"
import { createPiAgentDeps } from "../adapters/pi/agent-deps.ts"
import { createPiModelRegistry } from "../adapters/pi/model-runtime.ts"
import { createPiStageContext } from "../adapters/pi/stage-context.ts"
import { runContinuityAgent } from "../core/agents/continuity.ts"
import { runCriticAgent } from "../core/agents/critic.ts"
import { runPlannerAgent } from "../core/agents/planner.ts"
import { runWriterAgent } from "../core/agents/writer.ts"
import { openInBrowser } from "../core/browser.ts"
import { atomicWriteTextFile } from "../core/fs.ts"
import { loadStagePrompt } from "../core/i18n/prompts.ts"
import { findModelConfigPath, loadModelConfig, QualityError } from "../core/quality.ts"
import { parseQualityResponse } from "../core/quality-response.ts"
import { evaluateChapterQuality } from "../core/quality-runner.ts"
import { type StepArtifact, type StepResult, writeStepOutput } from "../core/render.ts"
import {
	formatStatusJson,
	PROJECT_STATUS_PATH,
	type ProjectStatusFile,
	readProjectStatus,
	rebuildProjectStatus,
} from "../core/status.ts"
import { renderStaticStatusHtml, startStatusServer } from "../core/status-server.ts"
import { approveChapter } from "../core/workflow/approve.ts"
import { parseFrontmatter } from "../core/workflow/status.ts"
import { writeNextChapter } from "../core/workflow/write.ts"

interface ParsedArgs {
	readonly command: string
	readonly chapter?: string
	readonly repo: string
	readonly config?: string
	readonly language?: "en" | "zh"
	readonly stageTokens: readonly string[]
	readonly json: boolean
	readonly html: boolean
	readonly serve: boolean
	readonly port: number
	readonly help: boolean
	readonly version: boolean
}

interface MutableFlags {
	repo: string
	config?: string
	language?: "en" | "zh"
	json: boolean
	html: boolean
	serve: boolean
	port: number
	help: boolean
	version: boolean
}

const BOOL_FLAGS: Readonly<
	Record<string, keyof Pick<MutableFlags, "json" | "html" | "serve" | "help" | "version">>
> = {
	"--json": "json",
	"--html": "html",
	"--serve": "serve",
	"--help": "help",
	"-h": "help",
	"--version": "version",
	"-v": "version",
}

function optionValue(argv: readonly string[], index: number, flag: string): string {
	const value = argv[index + 1]
	if (!value) throw new Error(`${flag} needs a value`)
	return value
}

function parseLanguage(value: string): "en" | "zh" {
	if (value === "en" || value === "zh") return value
	throw new Error(`--lang must be en or zh: ${value}`)
}

function applyValueOption(
	argv: readonly string[],
	index: number,
	arg: string,
	flags: MutableFlags,
): number | null {
	if (arg === "--repo") {
		flags.repo = optionValue(argv, index, arg)
		return 1
	}
	if (arg === "--config") {
		flags.config = optionValue(argv, index, arg)
		return 1
	}
	if (arg === "--lang" || arg === "--language") {
		flags.language = parseLanguage(optionValue(argv, index, arg))
		return 1
	}
	if (arg.startsWith("--lang=") || arg.startsWith("--language=")) {
		flags.language = parseLanguage(arg.slice(arg.indexOf("=") + 1))
		return 0
	}
	if (arg === "--port") {
		const value = optionValue(argv, index, arg)
		if (!/^\d+$/.test(value)) throw new Error("--port needs a numeric value")
		flags.port = Number(value)
		return 1
	}
	return null
}

const STAGE_BOOL_OPTIONS = new Set(["--world", "--politics", "--characters", "--tropes", "--plot"])
const STAGE_VALUE_OPTIONS = new Set([
	"--structure",
	"--premise",
	"--genre",
	"--tags",
	"--chapter",
	"--chapters",
	"--scope",
	"--input",
	"--rubric",
	"--mode",
	"--character",
	"--chapter-index",
])
const STAGE_INLINE_RE =
	/^--(?:structure|premise|genre|tags|chapter|chapters|scope|input|rubric|mode|character|chapter-index)=/

function parseArgs(argv: readonly string[]): ParsedArgs {
	const stageTokens: string[] = []
	const flags: MutableFlags = {
		repo: process.cwd(),
		json: false,
		html: false,
		serve: false,
		port: 4173,
		help: false,
		version: false,
	}
	const positional: string[] = []
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i] ?? ""
		const boolKey = BOOL_FLAGS[arg]
		if (boolKey) {
			flags[boolKey] = true
			continue
		}
		const consumed = applyValueOption(argv, i, arg, flags)
		if (consumed !== null) {
			i += consumed
			continue
		}
		if (STAGE_BOOL_OPTIONS.has(arg)) {
			stageTokens.push(arg)
			continue
		}
		if (STAGE_VALUE_OPTIONS.has(arg)) {
			const value = optionValue(argv, i, arg)
			stageTokens.push(arg, value)
			i += 1
			continue
		}
		if (STAGE_INLINE_RE.test(arg)) {
			stageTokens.push(arg)
			continue
		}
		if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`)
		positional.push(arg)
	}
	return {
		command: positional[0] ?? "help",
		chapter: positional[1],
		repo: resolve(flags.repo),
		config: flags.config,
		stageTokens,
		language: flags.language,
		json: flags.json,
		html: flags.html,
		serve: flags.serve,
		port: flags.port,
		help: flags.help,
		version: flags.version,
	}
}

function out(text: string): void {
	process.stdout.write(`${text}\n`)
}

function printHelp(): void {
	out(`novel — pstack-style novel writing CLI

Usage:
  novel status [--repo <path>] [--json] [--html]
  novel status rebuild [--repo <path>]
  novel status --serve [--repo <path>] [--port <n>]
  novel quality <chapter> [--repo <path>] [--config <path>] [--lang <en|zh>]
  novel approve <chapter> [--repo <path>]
  novel write [--repo <path>] [--lang <en|zh>]
  novel plan <chapter> [--chapters <n>] [--scope "..."] [--repo <path>] [--config <path>]
  novel draft <chapter> [--input "..."] [--repo <path>] [--config <path>]
  novel review <chapter> [--rubric "..."] [--repo <path>] [--config <path>]
  novel continuity <query> [--mode inspect|investigate|refresh] [--character <id>] [--repo <path>]
  novel bible [--world|--politics|--characters] [--repo <path>] [--config <path>] [--lang <en|zh>]
  novel outline [--structure <id>] [--premise "..."] [--repo <path>] [--config <path>]
  novel beats [--chapter <n>|--chapters <n>] [--repo <path>] [--config <path>]
  novel choices [--tropes|--plot] [--genre a,b] [--tags x,y] [--repo <path>] [--config <path>]
  novel --version
  novel --help

Status files:
  state/project-status.yaml
  state/status.html (static snapshot with --html)
`)
}

function summarize(status: ProjectStatusFile): string {
	const project = status.project
	const run = status.current_run
	return [
		`project: ${project.title} (${project.id})`,
		`status: ${project.status}`,
		`active_volume: ${project.active_volume}`,
		`current_chapter: ${project.current_chapter ?? "-"}`,
		`current_run: ${run ? `${run.step} / ${run.status} (${run.adapter})` : "idle"}`,
		`updated_at: ${project.updated_at}`,
	].join("\n")
}

function ensureStatus(repo: string, forceRebuild: boolean): ProjectStatusFile {
	const existing = forceRebuild ? null : readProjectStatus(repo)
	return existing ?? rebuildProjectStatus(repo)
}

function writeStaticStatusHtml(repo: string): string {
	const outPath = join(repo, "state", "status.html")
	atomicWriteTextFile(outPath, renderStaticStatusHtml(repo))
	return outPath
}

async function runStatus(args: ParsedArgs): Promise<number> {
	const status = ensureStatus(args.repo, args.chapter === "rebuild")
	if (args.json) {
		out(formatStatusJson(status))
		return 0
	}
	if (args.html) out(`html: ${writeStaticStatusHtml(args.repo)}`)
	if (args.serve) {
		const running = await startStatusServer({ repo: args.repo, port: args.port })
		out(`status server: ${running.url}`)
		return 0
	}
	out(summarize(status))
	const statusPath = join(args.repo, PROJECT_STATUS_PATH)
	out(`file: ${statusPath}${existsSync(statusPath) ? "" : " (not written)"}`)
	return 0
}

function extractText(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("")
}

function chapterLanguage(repo: string, chapter: string, flag?: "en" | "zh"): "en" | "zh" {
	if (flag) return flag
	const path = join(repo, "chapters", `${chapter}.md`)
	if (!existsSync(path)) return "en"
	const parsed = parseFrontmatter(readFileSync(path, "utf8"))
	return parsed.frontmatter.language === "zh" ? "zh" : "en"
}

function requireChapter(args: ParsedArgs): string {
	if (!args.chapter) throw new Error("chapter id is required")
	return args.chapter
}

async function runQuality(args: ParsedArgs): Promise<number> {
	const chapter = requireChapter(args)
	const configPath = args.config
		? resolve(args.config)
		: findModelConfigPath(args.repo, process.cwd())
	const config = loadModelConfig(configPath)
	const registry = await createPiModelRegistry()
	const lang = chapterLanguage(args.repo, chapter, args.language)
	const system = loadStagePrompt("quality", lang)
	const result = await evaluateChapterQuality({
		repo: args.repo,
		chapter,
		config,
		callQc: async (request) => {
			const qcModel = registry.find(request.qcModel.provider, request.qcModel.model)
			if (!qcModel) {
				throw new QualityError(
					"MODEL_NOT_FOUND",
					`QC model not available: ${request.qcModel.provider}/${request.qcModel.model}`,
				)
			}
			const userMessage = `Working language: ${lang}\nChapter: ${request.chapter}\n\n${request.content}`
			const response = await registry.complete(qcModel, {
				systemPrompt: system,
				messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
			})
			return parseQualityResponse(extractText(response), lang, system, userMessage)
		},
	})
	const report = result.report
	const output = await writeStepOutput(
		args.repo,
		{
			schema_version: 1,
			run_id: `run-quality-${Date.now()}`,
			step: "quality",
			project: basename(args.repo),
			status: report.verdict === "pass" ? "ok" : "waiting_for_author",
			summary: `Chapter ${chapter}: score ${report.score} (${report.verdict})`,
			inputs: { chapter, producer: report.producer_model, qc: report.qc_model },
			artifacts: [{ path: `state/quality/chapter-${chapter}.yaml`, kind: "yaml" }],
			sections: [
				{
					heading: "Axes",
					body: Object.entries(report.axes)
						.map(([axis, score]) => `${axis}: ${score}`)
						.join("\n"),
				},
			],
			quality: report,
			warnings: [],
			next_actions: ["novel status rebuild", `novel approve ${chapter}`],
			generated_at: report.created_at,
		},
		{ openBrowser: openInBrowser },
	)
	out(
		[
			`chapter: ${chapter}`,
			`score: ${report.score} (${report.verdict})`,
			`report: ${result.reportPath}`,
			`html: ${output.html_path}`,
		].join("\n"),
	)
	return 0
}

async function runApprove(args: ParsedArgs): Promise<number> {
	const chapter = requireChapter(args)
	const result = approveChapter(args.repo, chapter)
	const output = await writeStepOutput(
		args.repo,
		{
			schema_version: 1,
			run_id: `run-approve-${Date.now()}`,
			step: "approve",
			project: basename(args.repo),
			status: "ok",
			summary: `Chapter ${chapter} approved (score ${result.report.score})`,
			inputs: { chapter },
			artifacts: [
				{ path: `chapters/${chapter}.md`, kind: "markdown" },
				{ path: `state/quality/chapter-${chapter}.yaml`, kind: "yaml" },
			],
			sections: [
				{
					heading: "Quality",
					body: `score: ${result.report.score}\nverdict: ${result.report.verdict}`,
				},
			],
			quality: result.report,
			warnings: [],
			next_actions: ["novel status"],
			generated_at: new Date().toISOString(),
		},
		{ openBrowser: openInBrowser },
	)
	out(`approved chapter ${chapter} (score ${result.report.score})`)
	out(`html: ${output.html_path}`)
	return 0
}

interface StageOptions {
	readonly booleans: ReadonlySet<string>
	readonly values: ReadonlyMap<string, string>
}

function parseStageTokens(tokens: readonly string[]): StageOptions {
	const booleans = new Set<string>()
	const values = new Map<string, string>()
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i] ?? ""
		if (STAGE_BOOL_OPTIONS.has(token)) {
			booleans.add(token)
			continue
		}
		const eq = token.indexOf("=")
		if (token.startsWith("--") && eq > 0) {
			values.set(token.slice(0, eq), token.slice(eq + 1))
			continue
		}
		if (STAGE_VALUE_OPTIONS.has(token)) {
			const value = tokens[i + 1]
			if (value === undefined) throw new Error(`${token} needs a value`)
			values.set(token, value)
			i += 1
		}
	}
	return { booleans, values }
}

function splitCsv(value: string | undefined): string[] | undefined {
	if (value === undefined) return undefined
	const items = value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0)
	return items.length > 0 ? items : undefined
}

function parsePositiveInt(value: string | undefined, flag: string): number | undefined {
	if (value === undefined) return undefined
	if (!/^\d+$/.test(value)) throw new Error(`${flag} must be a positive integer`)
	const parsed = Number.parseInt(value, 10)
	if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${flag} must be a positive integer`)
	return parsed
}

function stageArtifacts(artifacts: readonly StageArtifactResult[]): readonly StepArtifact[] {
	return artifacts.map((artifact) => ({
		path: artifact.artifact,
		kind: artifact.artifact.endsWith(".yaml")
			? "yaml"
			: artifact.artifact.endsWith(".md")
				? "markdown"
				: "text",
	}))
}

async function emitStageOutput(
	repo: string,
	step: string,
	status: "ok" | "waiting_for_author",
	summary: string,
	artifacts: readonly StageArtifactResult[],
	sections: readonly { readonly heading: string; readonly body: string }[],
	warnings: readonly string[],
	nextActions: readonly string[],
): Promise<void> {
	rebuildProjectStatus(repo)
	const result: StepResult = {
		schema_version: 1,
		run_id: `run-${step}-${Date.now()}`,
		step,
		project: basename(repo),
		status,
		summary,
		inputs: {},
		artifacts: stageArtifacts(artifacts),
		sections,
		warnings,
		next_actions: nextActions,
		generated_at: new Date().toISOString(),
	}
	const output = await writeStepOutput(repo, result, { openBrowser: openInBrowser })
	out(`step: ${step}`)
	out(`status: ${status}`)
	out(`html: ${output.html_path}`)
}

async function runBible(args: ParsedArgs): Promise<number> {
	const options = parseStageTokens(args.stageTokens)
	const selected = ["--world", "--politics", "--characters"]
		.filter((flag) => options.booleans.has(flag))
		.map((flag) => flag.slice(2) as BibleStageName)
	const stages = selected.length > 0 ? selected : (["world", "politics", "characters"] as const)
	const ctx = await createPiStageContext(args.repo, args.config)
	const result = await runNovelBible(ctx, {
		stages,
		...(args.language ? { language: args.language } : {}),
	})
	const artifacts = [
		...result.stages.flatMap((outcome) => outcome.artifacts),
		...(result.worldTruth ? [result.worldTruth] : []),
	]
	const rolledBack = result.stages.filter((outcome) => outcome.status === "rolled-back")
	await emitStageOutput(
		args.repo,
		"bible",
		rolledBack.length > 0 ? "waiting_for_author" : "ok",
		`Bible completed: ${result.stages.length} stage(s)`,
		artifacts,
		result.stages.map((outcome) => ({
			heading: `bible: ${outcome.stage}`,
			body: `${outcome.status}\n${outcome.artifacts.map((item) => `${item.outcome}: ${item.artifact}`).join("\n")}`,
		})),
		rolledBack.map((outcome) => `${outcome.stage} rolled back`),
		["novel outline", "novel status rebuild"],
	)
	return 0
}

async function runOutline(args: ParsedArgs): Promise<number> {
	const options = parseStageTokens(args.stageTokens)
	const ctx = await createPiStageContext(args.repo, args.config)
	const result = await runNovelOutline(ctx, {
		...(options.values.get("--structure") ? { structure: options.values.get("--structure") } : {}),
		...(options.values.get("--premise") ? { premise: options.values.get("--premise") } : {}),
		...(args.language ? { language: args.language } : {}),
	})
	await emitStageOutput(
		args.repo,
		"outline",
		result.status === "approved" ? "ok" : "waiting_for_author",
		result.structure
			? `Outline ${result.status}: ${result.structure.title}`
			: `Outline ${result.status}`,
		result.artifacts,
		[
			{
				heading: "Structure",
				body: result.structure
					? `${result.structure.id} — ${result.structure.title} (${result.structure.language})`
					: "(none)",
			},
		],
		result.warnings,
		["novel beats", "novel status rebuild"],
	)
	return 0
}

async function runBeats(args: ParsedArgs): Promise<number> {
	const options = parseStageTokens(args.stageTokens)
	const chapter = parsePositiveInt(options.values.get("--chapter"), "--chapter")
	const chapters = parsePositiveInt(options.values.get("--chapters"), "--chapters")
	const ctx = await createPiStageContext(args.repo, args.config)
	const result = await runNovelBeats(ctx, {
		...(chapter !== undefined ? { chapter } : {}),
		...(chapters !== undefined ? { chapters } : {}),
		...(args.language ? { language: args.language } : {}),
	})
	await emitStageOutput(
		args.repo,
		"beats",
		result.status === "approved" ? "ok" : "waiting_for_author",
		`Beats ${result.status}: ${result.artifacts.length} artifact(s)`,
		result.artifacts,
		[],
		[],
		["novel plan", "novel status rebuild"],
	)
	return 0
}

async function runChoices(args: ParsedArgs): Promise<number> {
	const options = parseStageTokens(args.stageTokens)
	const stages = ["--tropes", "--plot"]
		.filter((flag) => options.booleans.has(flag))
		.map((flag) => (flag === "--plot" ? "plot" : "tropes")) as ChoiceStage[]
	const genre = splitCsv(options.values.get("--genre"))
	const tags = splitCsv(options.values.get("--tags"))
	const ctx = await createPiStageContext(args.repo, args.config)
	const result = await runNovelChoices(ctx, {
		...(stages.length > 0 ? { stages } : {}),
		...(genre ? { genre } : {}),
		...(tags ? { tags } : {}),
		...(args.language ? { language: args.language } : {}),
	})
	await emitStageOutput(
		args.repo,
		"choices",
		result.status === "approved" ? "ok" : "waiting_for_author",
		`Choices ${result.status}: ${result.artifacts.length} artifact(s)`,
		result.artifacts,
		[],
		result.warnings,
		["novel plan", "novel status rebuild"],
	)
	return 0
}

async function runPlan(args: ParsedArgs): Promise<number> {
	const chapter = requireChapter(args)
	const options = parseStageTokens(args.stageTokens)
	const lang = chapterLanguage(args.repo, chapter, args.language)
	const chapters = parsePositiveInt(options.values.get("--chapters"), "--chapters")
	const deps = await createPiAgentDeps(args.repo, args.config, (message) => out(message))
	const result = await runPlannerAgent(deps, {
		chapterId: chapter,
		...(chapters !== undefined ? { chapters } : {}),
		...(options.values.get("--scope") ? { scope: options.values.get("--scope") } : {}),
		language: lang,
	})
	out(result.text)
	return 0
}

async function runDraft(args: ParsedArgs): Promise<number> {
	const chapter = requireChapter(args)
	const options = parseStageTokens(args.stageTokens)
	const lang = chapterLanguage(args.repo, chapter, args.language)
	const deps = await createPiAgentDeps(args.repo, args.config, (message) => out(message))
	const result = await runWriterAgent(deps, {
		chapterId: chapter,
		...(options.values.get("--input") ? { input: options.values.get("--input") } : {}),
		language: lang,
	})
	out(result.text)
	return 0
}

async function runReview(args: ParsedArgs): Promise<number> {
	const chapter = requireChapter(args)
	const options = parseStageTokens(args.stageTokens)
	const lang = chapterLanguage(args.repo, chapter, args.language)
	const deps = await createPiAgentDeps(args.repo, args.config, (message) => out(message))
	const result = await runCriticAgent(deps, {
		chapterId: chapter,
		...(options.values.get("--rubric") ? { rubric: options.values.get("--rubric") } : {}),
		language: lang,
	})
	out(result.text)
	return 0
}

async function runContinuity(args: ParsedArgs): Promise<number> {
	const query = args.chapter?.trim()
	if (!query) throw new Error("continuity query is required")
	const options = parseStageTokens(args.stageTokens)
	const mode = options.values.get("--mode")
	if (mode && !["inspect", "investigate", "refresh"].includes(mode)) {
		throw new Error(`--mode must be inspect, investigate, or refresh: ${mode}`)
	}
	const chapterIndex = parsePositiveInt(options.values.get("--chapter-index"), "--chapter-index")
	const result = await runContinuityAgent(
		{ cwd: args.repo, notify: (message) => out(message) },
		{
			query,
			...(mode ? { mode: mode as "inspect" | "investigate" | "refresh" } : {}),
			...(options.values.get("--character")
				? { character: options.values.get("--character") }
				: {}),
			...(chapterIndex !== undefined ? { chapterIndex } : {}),
			language: args.language ?? "en",
		},
	)
	out(result.text)
	return 0
}

async function runWrite(args: ParsedArgs): Promise<number> {
	const result = await writeNextChapter(args.repo)
	const step: StepResult = {
		schema_version: 1,
		run_id: `run-write-${Date.now()}`,
		step: "write",
		project: basename(args.repo),
		status: result.saved ? "ok" : "waiting_for_author",
		summary: result.saved
			? `Chapter ${result.chapterNumber} saved → drafted`
			: `Chapter ${result.chapterNumber} editor exited without saving`,
		inputs: { chapter: result.chapterNumber, created: result.created },
		artifacts: [{ path: result.chapterPath, kind: "markdown" }],
		sections: [
			{
				heading: "Chapter",
				body: `path: ${result.chapterPath}\nsaved: ${result.saved}\nduration_ms: ${result.durationMs}`,
			},
		],
		warnings: result.saved ? [] : ["editor exited without saving; status unchanged"],
		next_actions: result.saved
			? [`novel quality ${String(result.chapterNumber).padStart(4, "0")}`]
			: ["novel write"],
		generated_at: new Date().toISOString(),
	}
	const output = await writeStepOutput(args.repo, step, { openBrowser: openInBrowser })
	out(`chapter: ${result.chapterNumber}`)
	out(`status: ${result.saved ? "drafted" : "unchanged"}`)
	out(`html: ${output.html_path}`)
	return 0
}

function packageVersion(): string {
	const raw = readFileSync(new URL("../../package.json", import.meta.url), "utf8")
	const parsed = JSON.parse(raw) as { version?: unknown }
	return typeof parsed.version === "string" ? parsed.version : "unknown"
}

async function run(argv: readonly string[]): Promise<number> {
	const args = parseArgs(argv)
	if (args.version) {
		out(packageVersion())
		return 0
	}
	if (args.help || args.command === "help") {
		printHelp()
		return 0
	}
	if (args.command === "status") return runStatus(args)
	if (args.command === "quality") return runQuality(args)
	if (args.command === "approve") return runApprove(args)
	if (args.command === "write") return runWrite(args)
	if (args.command === "plan") return runPlan(args)
	if (args.command === "draft") return runDraft(args)
	if (args.command === "review") return runReview(args)
	if (args.command === "continuity") return runContinuity(args)
	if (args.command === "bible") return runBible(args)
	if (args.command === "outline") return runOutline(args)
	if (args.command === "beats") return runBeats(args)
	if (args.command === "choices") return runChoices(args)
	process.stderr.write(`unknown command: ${args.command}\n\n`)
	printHelp()
	return 2
}

run(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code
	})
	.catch((error: unknown) => {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
		process.exitCode = 1
	})
