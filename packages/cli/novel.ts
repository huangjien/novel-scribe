import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { atomicWriteTextFile } from "../core/fs.ts"
import {
	formatStatusJson,
	PROJECT_STATUS_PATH,
	type ProjectStatusFile,
	readProjectStatus,
	rebuildProjectStatus,
} from "../core/status.ts"
import { renderStaticStatusHtml, startStatusServer } from "../core/status-server.ts"

interface ParsedArgs {
	readonly command: string
	readonly subcommand?: string
	readonly repo: string
	readonly json: boolean
	readonly html: boolean
	readonly serve: boolean
	readonly port: number
	readonly help: boolean
}

interface MutableFlags {
	repo: string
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
		if (arg === "--repo") {
			flags.repo = optionValue(argv, i, arg)
			i += 1
			continue
		}
		if (arg === "--port") {
			const value = optionValue(argv, i, arg)
			if (!/^\d+$/.test(value)) throw new Error("--port needs a numeric value")
			flags.port = Number(value)
			i += 1
			continue
		}
		if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`)
		positional.push(arg)
	}
	return {
		command: positional[0] ?? "help",
		subcommand: positional[1],
		repo: resolve(flags.repo),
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
	const status = ensureStatus(args.repo, args.subcommand === "rebuild")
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

async function run(argv: readonly string[]): Promise<number> {
	const args = parseArgs(argv)
	if (args.help || args.command === "help") {
		printHelp()
		return 0
	}
	if (args.command !== "status") {
		process.stderr.write(`unknown command: ${args.command}\n\n`)
		printHelp()
		return 2
	}
	return runStatus(args)
}

run(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code
	})
	.catch((error: unknown) => {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
		process.exitCode = 1
	})
