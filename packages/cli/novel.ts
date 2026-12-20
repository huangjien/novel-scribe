import { existsSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { createPiModelRegistry } from "../adapters/pi/model-runtime.ts"
import { openInBrowser } from "../core/browser.ts"
import { atomicWriteTextFile } from "../core/fs.ts"
import { loadStagePrompt } from "../core/i18n/prompts.ts"
import {
	findModelConfigPath,
	loadModelConfig,
	QualityError,
	resolveRolePair,
} from "../core/quality.ts"
import { parseQualityResponse } from "../core/quality-response.ts"
import { evaluateChapterQuality } from "../core/quality-runner.ts"
import { writeStepOutput } from "../core/render.ts"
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

interface ParsedArgs {
	readonly command: string
	readonly chapter?: string
	readonly repo: string
	readonly config?: string
	readonly language?: "en" | "zh"
	readonly json: boolean
	readonly html: boolean
	readonly serve: boolean
	readonly port: number
	readonly help: boolean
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
}

const BOOL_FLAGS: Readonly<
	Record<string, keyof Pick<MutableFlags, "json" | "html" | "serve" | "help">>
> = {
	"--json": "json",
	"--html": "html",
	"--serve": "serve",
	"--help": "help",
	"-h": "help",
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

function parseArgs(argv: readonly string[]): ParsedArgs {
	const flags: MutableFlags = {
		repo: process.cwd(),
		json: false,
		html: false,
		serve: false,
		port: 4173,
		help: false,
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
		if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`)
		positional.push(arg)
	}
	return {
		command: positional[0] ?? "help",
		chapter: positional[1],
		repo: resolve(flags.repo),
		config: flags.config,
		language: flags.language,
		json: flags.json,
		html: flags.html,
		serve: flags.serve,
		port: flags.port,
		help: flags.help,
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
	const pair = resolveRolePair(config)
	const registry = await createPiModelRegistry()
	const qcModel = registry.find(pair.qc.provider, pair.qc.model)
	if (!qcModel) {
		throw new QualityError(
			"MODEL_NOT_FOUND",
			`QC model not available: ${pair.qc.provider}/${pair.qc.model}`,
		)
	}
	const lang = chapterLanguage(args.repo, chapter, args.language)
	const system = loadStagePrompt("quality", lang)
	const result = await evaluateChapterQuality({
		repo: args.repo,
		chapter,
		config,
		callQc: async (request) => {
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
			inputs: { chapter, producer: pair.producer, qc: pair.qc },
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

async function run(argv: readonly string[]): Promise<number> {
	const args = parseArgs(argv)
	if (args.help || args.command === "help") {
		printHelp()
		return 0
	}
	if (args.command === "status") return runStatus(args)
	if (args.command === "quality") return runQuality(args)
	if (args.command === "approve") return runApprove(args)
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
