/**
 * Prompt eval runner — two layers (design P3 / ADR-0014 Q40).
 *
 * Layer 1 — structural (CI-safe, no network/LLM):
 *   `npm run eval`
 *   Builds each case's prompt envelope for en + zh (path, bytes, content sha256,
 *   `## Section` list, input hash), compares it with
 *   `evals/<agent>/__snapshots__/<case>.envelope.yaml`, and writes
 *   `evals/report.yaml`. Exits 0 only when every snapshot matches; changing a
 *   prompt body makes the run fail.
 *   Explicit opt-in snapshot regeneration: `npm run eval -- --write-snapshots`.
 *
 * Layer 2 — judge (opt-in):
 *   `npm run eval:judge -- --judge <provider> --generator <provider>`
 *   Requires both flags and rejects judge provider === generator provider.
 *   Every judge response is parsed strictly: non-JSON, non-object, a missing
 *   expected axis, or a non-numeric score throws — failure never reads as pass.
 *   Offline providers `mock` and `mock-alt` return deterministic JSON; set
 *   `PROMPT_EVAL_JUDGE_RESPONSE` to supply a raw fixture response instead.
 *
 * Optional flags: `--eval-root <dir>` (default `evals/`), `--prompts-root <dir>`
 * (default `prompts/`).
 */

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { dump, load } from "js-yaml"
import { AGENT_NAMES, STAGE_NAMES } from "../extensions/i18n/prompts.ts"

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), "..")
const DEFAULT_EVAL_ROOT = join(REPO_ROOT, "evals")
const DEFAULT_PROMPTS_ROOT = join(REPO_ROOT, "prompts")
const SNAPSHOT_DIR = "__snapshots__"

export interface PromptEnvelope {
	path: string
	bytes: number
	content_sha256: string
	sections: string[]
	input_bytes: number
	input_sha256: string
}

export interface CaseEnvelope {
	case: string
	agent: string
	prompt_hash: string
	envelopes: { en: PromptEnvelope; zh: PromptEnvelope }
}

export interface EvalCase {
	agent: string
	caseId: string
	input: string
	expects: string[]
	provenance: string
	recorded: Record<string, unknown>
}

export interface StructuralFailure {
	case: string
	message: string
}

export interface StructuralCaseResult {
	agent: string
	case: string
	prompt_hash: string
	structural: "pass" | "drift" | "missing-snapshot"
}

export interface StructuralEvalResult {
	ok: boolean
	failures: StructuralFailure[]
	cases: StructuralCaseResult[]
}

export interface StructuralEvalOptions {
	writeSnapshots?: boolean
}

export interface JudgeRequest {
	agent: string
	caseId: string
	caseLabel: string
	promptPath: string
	prompt: string
	input: string
	expects: string[]
	judgeProvider: string
	generatorProvider: string
}

export type JudgeCall = (request: JudgeRequest) => unknown | Promise<unknown>

export interface JudgeEvalOptions {
	judgeProvider?: string
	generatorProvider?: string
	callJudge: JudgeCall
	evalRoot?: string
	promptsRoot?: string
}

export interface JudgeCaseResult {
	agent: string
	case: string
	prompt_hash: string
	pass: boolean
	scores: Record<string, number>
}

export interface JudgeEvalResult {
	ok: boolean
	results: JudgeCaseResult[]
}

export interface JudgeValidationResult {
	pass: boolean
	scores: Record<string, number>
}

export type JudgeProviderCall = (request: JudgeRequest) => Promise<string>

/** Deterministic offline judge providers — no network. */
export const EVAL_PROVIDERS: Record<string, JudgeProviderCall> = {
	mock: async (request) => JSON.stringify(axesAsJson(request.expects, 7)),
	"mock-alt": async (request) => JSON.stringify(axesAsJson(request.expects, 8)),
}

function axesAsJson(expects: readonly string[], score: number): Record<string, number> {
	const scores: Record<string, number> = {}
	for (const axis of expects) {
		scores[axis] = score
	}
	return scores
}

function sha256(text: string): string {
	return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`
}

function asRecord(value: unknown): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null
	return value as Record<string, unknown>
}

/** Structural prompt envelope for one prompt file + case input. */
export function buildEnvelope(promptPath: string, text: string, input: string): PromptEnvelope {
	const sections = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => /^##\s+\S/.test(line))
	return {
		path: promptPath,
		bytes: Buffer.byteLength(text, "utf8"),
		content_sha256: sha256(text),
		sections,
		input_bytes: Buffer.byteLength(input, "utf8"),
		input_sha256: sha256(input),
	}
}

function resolvePromptRelative(agent: string): string | null {
	if ((AGENT_NAMES as readonly string[]).includes(agent)) return `${agent}.md`
	if ((STAGE_NAMES as readonly string[]).includes(agent)) return `stages/${agent}.md`
	return null
}

function parseCaseDoc(
	doc: unknown,
): { ok: true; value: Omit<EvalCase, "agent" | "caseId"> } | { ok: false; message: string } {
	const record = asRecord(doc)
	if (!record) return { ok: false, message: "case file must be a YAML mapping" }
	if (typeof record.input !== "string") return { ok: false, message: "case.input must be a string" }
	if (
		!Array.isArray(record.expects) ||
		record.expects.length === 0 ||
		record.expects.some((axis) => typeof axis !== "string" || axis.trim() === "")
	) {
		return { ok: false, message: "case.expects must be a non-empty array of axis strings" }
	}
	if (typeof record.provenance !== "string") {
		return { ok: false, message: "case.provenance must be a string" }
	}
	if (!asRecord(record.recorded)) return { ok: false, message: "case.recorded must be a mapping" }
	return {
		ok: true,
		value: {
			input: record.input,
			expects: record.expects as string[],
			provenance: record.provenance,
			recorded: record.recorded as Record<string, unknown>,
		},
	}
}

function listAgentDirs(evalRoot: string): string[] {
	return readdirSync(evalRoot, { withFileTypes: true })
		.filter(
			(entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== SNAPSHOT_DIR,
		)
		.map((entry) => entry.name)
		.sort()
}

function loadCases(evalRoot: string): { cases: EvalCase[]; failures: StructuralFailure[] } {
	const cases: EvalCase[] = []
	const failures: StructuralFailure[] = []
	if (!existsSync(evalRoot)) {
		return { cases, failures: [{ case: "*", message: `eval root not found: ${evalRoot}` }] }
	}
	for (const agent of listAgentDirs(evalRoot)) {
		const agentDir = join(evalRoot, agent)
		const files = readdirSync(agentDir)
			.filter((name) => name.endsWith(".yaml"))
			.sort()
		for (const file of files) {
			const caseId = file.slice(0, -".yaml".length)
			const caseLabel = `${agent}/${caseId}`
			let doc: unknown
			try {
				doc = load(readFileSync(join(agentDir, file), "utf8"))
			} catch (error) {
				failures.push({ case: caseLabel, message: `invalid YAML: ${errorMessage(error)}` })
				continue
			}
			const parsed = parseCaseDoc(doc)
			if (!parsed.ok) {
				failures.push({ case: caseLabel, message: parsed.message })
				continue
			}
			cases.push({ agent, caseId, ...parsed.value })
		}
	}
	return { cases, failures }
}

function readPrompt(promptsRoot: string, relativePath: string): string | null {
	const filePath = join(promptsRoot, relativePath)
	if (!existsSync(filePath)) return null
	return readFileSync(filePath, "utf8")
}

function buildCaseEnvelope(
	agent: string,
	caseId: string,
	input: string,
	promptsRoot: string,
): { ok: true; value: CaseEnvelope } | { ok: false; message: string } {
	const relative = resolvePromptRelative(agent)
	if (!relative) return { ok: false, message: `unknown agent/stage "${agent}"` }
	const zhRelative = join("zh", relative)
	const enText = readPrompt(promptsRoot, relative)
	if (enText === null) return { ok: false, message: `missing en prompt file: ${relative}` }
	const zhText = readPrompt(promptsRoot, zhRelative)
	if (zhText === null) return { ok: false, message: `missing zh prompt file: ${zhRelative}` }
	const rootName = basename(resolve(promptsRoot))
	const en = buildEnvelope(`${rootName}/${relative}`, enText, input)
	const zh = buildEnvelope(`${rootName}/${zhRelative.split("\\").join("/")}`, zhText, input)
	const promptHash = sha256(JSON.stringify({ en: en.content_sha256, zh: zh.content_sha256 }))
	return {
		ok: true,
		value: { case: caseId, agent, prompt_hash: promptHash, envelopes: { en, zh } },
	}
}

function deepEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
		return a.every((item, index) => deepEqual(item, b[index]))
	}
	const recordA = asRecord(a)
	const recordB = asRecord(b)
	if (!recordA || !recordB) return false
	const keysA = Object.keys(recordA)
	const keysB = Object.keys(recordB)
	if (keysA.length !== keysB.length) return false
	return keysA.every((key) => key in recordB && deepEqual(recordA[key], recordB[key]))
}

function describeDrift(actual: CaseEnvelope, expected: unknown): string {
	const expectedRecord = asRecord(expected)
	const expectedEnvelopes = expectedRecord ? asRecord(expectedRecord.envelopes) : null
	if (!expectedEnvelopes) return "snapshot drift: expected envelope shape changed"
	for (const lang of ["en", "zh"] as const) {
		const expectedEnv = asRecord(expectedEnvelopes[lang])
		const actualEnv = actual.envelopes[lang]
		if (!expectedEnv) return `snapshot drift: snapshot missing "${lang}" envelope`
		if (expectedEnv.content_sha256 !== actualEnv.content_sha256) {
			return `prompt drift (${lang}): content_sha256 changed`
		}
		if (!deepEqual(expectedEnv.sections, actualEnv.sections)) {
			return `section drift (${lang}): structural sections changed`
		}
		if (expectedEnv.input_sha256 !== actualEnv.input_sha256) {
			return `input drift (${lang}): case input changed`
		}
		if (!deepEqual(expectedEnv, actualEnv)) {
			return `envelope metadata drift (${lang})`
		}
	}
	return "snapshot drift"
}

/** Run the structural layer: compute envelopes and compare against snapshots. */
export function runStructuralEval(
	evalRoot: string = DEFAULT_EVAL_ROOT,
	promptsRoot: string = DEFAULT_PROMPTS_ROOT,
	options: StructuralEvalOptions = {},
): StructuralEvalResult {
	const loaded = loadCases(evalRoot)
	const failures = [...loaded.failures]
	const cases: StructuralCaseResult[] = []
	for (const evalCase of loaded.cases) {
		const caseLabel = `${evalCase.agent}/${evalCase.caseId}`
		const built = buildCaseEnvelope(evalCase.agent, evalCase.caseId, evalCase.input, promptsRoot)
		if (!built.ok) {
			failures.push({ case: caseLabel, message: built.message })
			continue
		}
		const actual = built.value
		const snapshotPath = join(
			evalRoot,
			evalCase.agent,
			SNAPSHOT_DIR,
			`${evalCase.caseId}.envelope.yaml`,
		)
		if (options.writeSnapshots) {
			mkdirSync(dirname(snapshotPath), { recursive: true })
			writeFileSync(snapshotPath, dump(actual, { lineWidth: -1, noRefs: true }), "utf8")
			cases.push({
				agent: evalCase.agent,
				case: evalCase.caseId,
				prompt_hash: actual.prompt_hash,
				structural: "pass",
			})
			continue
		}
		if (!existsSync(snapshotPath)) {
			failures.push({
				case: caseLabel,
				message: "missing snapshot — run npm run eval -- --write-snapshots",
			})
			cases.push({
				agent: evalCase.agent,
				case: evalCase.caseId,
				prompt_hash: actual.prompt_hash,
				structural: "missing-snapshot",
			})
			continue
		}
		let expected: unknown
		try {
			expected = load(readFileSync(snapshotPath, "utf8"))
		} catch (error) {
			failures.push({ case: caseLabel, message: `invalid snapshot YAML: ${errorMessage(error)}` })
			continue
		}
		if (!deepEqual(actual, expected)) {
			failures.push({ case: caseLabel, message: describeDrift(actual, expected) })
			cases.push({
				agent: evalCase.agent,
				case: evalCase.caseId,
				prompt_hash: actual.prompt_hash,
				structural: "drift",
			})
			continue
		}
		cases.push({
			agent: evalCase.agent,
			case: evalCase.caseId,
			prompt_hash: actual.prompt_hash,
			structural: "pass",
		})
	}
	return { ok: failures.length === 0, failures, cases }
}

/** Write `evals/report.yaml` summarizing case prompt hashes and structural status. */
export function writeReport(evalRoot: string, cases: readonly StructuralCaseResult[]): string {
	const reportPath = join(evalRoot, "report.yaml")
	const rows = [...cases]
		.sort((a, b) => `${a.agent}/${a.case}`.localeCompare(`${b.agent}/${b.case}`))
		.map((row) => ({
			case: row.case,
			agent: row.agent,
			prompt_hash: row.prompt_hash,
			structural: row.structural,
			judged: "skipped",
		}))
	const report = { schema: "prompt-evals-report/1", cases: rows }
	writeFileSync(reportPath, dump(report, { lineWidth: -1, noRefs: true }), "utf8")
	return reportPath
}

/**
 * Strictly validate a judge response. Throws on non-JSON, non-object, a missing
 * expected axis, or a non-finite/non-numeric score. Never defaults to pass.
 */
export function validateJudgeResponse(
	raw: unknown,
	expects: readonly string[],
): JudgeValidationResult {
	if (expects.length === 0) throw new Error("judge validation: no expected axes")
	let parsed: unknown = raw
	if (typeof raw === "string") {
		try {
			parsed = JSON.parse(raw)
		} catch (error) {
			throw new Error(`judge response is not valid JSON: ${errorMessage(error)}`)
		}
	}
	const record = asRecord(parsed)
	if (!record) throw new Error("judge response must be a JSON object")
	const scores: Record<string, number> = {}
	for (const axis of expects) {
		if (!(axis in record)) {
			throw new Error(`judge response missing expected axis "${axis}"`)
		}
		const score = record[axis]
		if (typeof score !== "number" || !Number.isFinite(score)) {
			throw new Error(`judge response axis "${axis}" is not a finite number`)
		}
		scores[axis] = score
	}
	return { pass: true, scores }
}

async function runJudgeCase(
	evalCase: EvalCase,
	promptsRoot: string,
	judgeProvider: string,
	generatorProvider: string,
	callJudge: JudgeCall,
): Promise<JudgeCaseResult> {
	const caseLabel = `${evalCase.agent}/${evalCase.caseId}`
	const built = buildCaseEnvelope(evalCase.agent, evalCase.caseId, evalCase.input, promptsRoot)
	if (!built.ok) throw new Error(`judge eval: ${caseLabel}: ${built.message}`)
	const relative = resolvePromptRelative(evalCase.agent)
	if (!relative) throw new Error(`judge eval: ${caseLabel}: unknown agent`)
	const prompt = readPrompt(promptsRoot, relative)
	if (prompt === null) throw new Error(`judge eval: ${caseLabel}: missing prompt`)
	const request: JudgeRequest = {
		agent: evalCase.agent,
		caseId: evalCase.caseId,
		caseLabel,
		promptPath: built.value.envelopes.en.path,
		prompt,
		input: evalCase.input,
		expects: evalCase.expects,
		judgeProvider,
		generatorProvider,
	}
	let raw: unknown
	try {
		raw = await callJudge(request)
	} catch (error) {
		throw new Error(`judge eval failed for ${caseLabel}: ${errorMessage(error)}`)
	}
	try {
		const validated = validateJudgeResponse(raw, evalCase.expects)
		return {
			agent: evalCase.agent,
			case: evalCase.caseId,
			prompt_hash: built.value.prompt_hash,
			pass: validated.pass,
			scores: validated.scores,
		}
	} catch (error) {
		throw new Error(`judge eval failed for ${caseLabel}: ${errorMessage(error)}`)
	}
}

/** Run the judge layer across all eval cases, requiring distinct providers. */
export async function runJudgeEval(options: JudgeEvalOptions): Promise<JudgeEvalResult> {
	const judgeProvider = normalizeProvider(options.judgeProvider)
	const generatorProvider = normalizeProvider(options.generatorProvider)
	if (!judgeProvider) throw new Error("judge eval requires --judge <provider>")
	if (!generatorProvider) throw new Error("judge eval requires --generator <provider>")
	if (judgeProvider.toLowerCase() === generatorProvider.toLowerCase()) {
		throw new Error(`judge provider must differ from generator provider (both "${judgeProvider}")`)
	}
	const evalRoot = options.evalRoot ?? DEFAULT_EVAL_ROOT
	const promptsRoot = options.promptsRoot ?? DEFAULT_PROMPTS_ROOT
	const loaded = loadCases(evalRoot)
	if (loaded.failures.length > 0) {
		const details = loaded.failures.map((f) => `${f.case}: ${f.message}`).join("; ")
		throw new Error(`judge eval: invalid eval data: ${details}`)
	}
	const results: JudgeCaseResult[] = []
	for (const evalCase of loaded.cases) {
		results.push(
			await runJudgeCase(
				evalCase,
				promptsRoot,
				judgeProvider,
				generatorProvider,
				options.callJudge,
			),
		)
	}
	return { ok: true, results }
}

function normalizeProvider(value: string | undefined): string | null {
	if (typeof value !== "string") return null
	const trimmed = value.trim()
	return trimmed.length > 0 ? trimmed : null
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

interface ParsedArgs {
	judgeLayer: boolean
	judgeProvider?: string
	generatorProvider?: string
	writeSnapshots: boolean
	evalRoot?: string
	promptsRoot?: string
}

function takeFlagValue(args: readonly string[], index: number, flag: string): string {
	const next = args[index + 1]
	if (next === undefined || next.startsWith("--")) {
		throw new Error(`missing value for ${flag}`)
	}
	return next
}

function applyJudgeFlag(args: readonly string[], index: number, parsed: ParsedArgs): number {
	parsed.judgeLayer = true
	const next = args[index + 1]
	if (next !== undefined && !next.startsWith("--")) {
		parsed.judgeProvider = next
		return index + 1
	}
	return index
}

function parseArgs(args: readonly string[]): ParsedArgs {
	const parsed: ParsedArgs = { judgeLayer: false, writeSnapshots: false }
	let i = 0
	while (i < args.length) {
		const arg = args[i]
		if (arg === "--judge") {
			i = applyJudgeFlag(args, i, parsed)
		} else if (arg === "--generator") {
			parsed.judgeLayer = true
			parsed.generatorProvider = takeFlagValue(args, i, arg)
			i++
		} else if (arg === "--eval-root") {
			parsed.evalRoot = takeFlagValue(args, i, arg)
			i++
		} else if (arg === "--prompts-root") {
			parsed.promptsRoot = takeFlagValue(args, i, arg)
			i++
		} else if (arg === "--write-snapshots") {
			parsed.writeSnapshots = true
		} else {
			throw new Error(`unknown argument: ${String(arg)}`)
		}
		i++
	}
	return parsed
}

function providerCall(name: string): JudgeProviderCall {
	const base = EVAL_PROVIDERS[name]
	if (!base) {
		throw new Error(
			`unknown provider "${name}" (available offline providers: ${Object.keys(EVAL_PROVIDERS).join(", ")})`,
		)
	}
	const fixture = process.env.PROMPT_EVAL_JUDGE_RESPONSE
	if (fixture !== undefined) return async () => fixture
	return base
}

async function runStructuralCli(parsed: ParsedArgs): Promise<void> {
	const evalRoot = parsed.evalRoot ? resolve(parsed.evalRoot) : DEFAULT_EVAL_ROOT
	const promptsRoot = parsed.promptsRoot ? resolve(parsed.promptsRoot) : DEFAULT_PROMPTS_ROOT
	const result = runStructuralEval(evalRoot, promptsRoot, {
		writeSnapshots: parsed.writeSnapshots,
	})
	if (existsSync(evalRoot) && result.cases.length > 0) {
		writeReport(evalRoot, result.cases)
	}
	if (!result.ok) {
		for (const failure of result.failures) {
			console.error(`prompt-eval: FAIL ${failure.case}: ${failure.message}`)
		}
		console.error(`prompt-eval: ${result.failures.length} failure(s) (structural)`)
		process.exitCode = 1
		return
	}
	const verb = parsed.writeSnapshots ? "wrote snapshots and report for" : "pass"
	process.stdout.write(`prompt-eval: ${result.cases.length} cases ${verb}\n`)
}

async function runJudgeCli(parsed: ParsedArgs): Promise<void> {
	const judgeProvider = normalizeProvider(parsed.judgeProvider)
	const generatorProvider = normalizeProvider(parsed.generatorProvider)
	if (
		judgeProvider &&
		generatorProvider &&
		judgeProvider.toLowerCase() === generatorProvider.toLowerCase()
	) {
		throw new Error(`judge provider must differ from generator provider (both "${judgeProvider}")`)
	}
	const callJudge = async (request: JudgeRequest): Promise<unknown> => {
		if (!request.judgeProvider) throw new Error("missing judge provider")
		return providerCall(request.judgeProvider)(request)
	}
	const result = await runJudgeEval({
		judgeProvider: parsed.judgeProvider,
		generatorProvider: parsed.generatorProvider,
		callJudge,
		evalRoot: parsed.evalRoot ? resolve(parsed.evalRoot) : DEFAULT_EVAL_ROOT,
		promptsRoot: parsed.promptsRoot ? resolve(parsed.promptsRoot) : DEFAULT_PROMPTS_ROOT,
	})
	for (const row of result.results) {
		process.stdout.write(
			`prompt-eval[judge]: ${row.agent}/${row.case} ${row.pass ? "pass" : "fail"} ${JSON.stringify(row.scores)}\n`,
		)
	}
	process.stdout.write(`prompt-eval: ${result.results.length} cases judged\n`)
}

async function main(): Promise<void> {
	const parsed = parseArgs(process.argv.slice(2))
	if (parsed.judgeLayer) {
		await runJudgeCli(parsed)
	} else {
		await runStructuralCli(parsed)
	}
}

const invokedDirectly =
	process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(SCRIPT_PATH)

if (invokedDirectly) {
	main().catch((error: unknown) => {
		console.error(`prompt-eval: ${errorMessage(error)}`)
		process.exitCode = 1
	})
}
