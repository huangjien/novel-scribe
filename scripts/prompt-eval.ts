/** Two-layer prompt eval (P3 / ADR-0014 Q40): structural snapshots via `npm run eval` (+ `--write-snapshots`), judge via `npm run eval:judge -- --judge <p> --generator <p>`. */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"
import { dump, load } from "js-yaml"
import { AGENT_NAMES, STAGE_NAMES } from "../extensions/i18n/prompts.ts"

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), "..")
const SNAPSHOT_DIR = "__snapshots__"
const DEFAULT_EVAL_ROOT = join(REPO_ROOT, "evals")
const DEFAULT_PROMPTS_ROOT = join(REPO_ROOT, "prompts")
const MISSING_SNAPSHOT = "missing snapshot — run npm run eval -- --write-snapshots"
const EXPECTS_ERROR = "case.expects must be a non-empty array of axis strings"
type Rec = Record<string, unknown>
type Scores = Record<string, number>
type Axes = readonly string[]
type PromptHead = { path: string; bytes: number; content_sha256: string }
type PromptTail = { sections: string[]; input_bytes: number; input_sha256: string }
export type PromptEnvelope = PromptHead & PromptTail
type CaseCore = { case: string; agent: string; prompt_hash: string }
export type CaseEnvelope = CaseCore & { envelopes: { en: PromptEnvelope; zh: PromptEnvelope } }
type EvalCore = { input: string; expects: string[]; provenance: string; recorded: Rec }
export type EvalCase = { agent: string; caseId: string } & EvalCore
export type StructuralFailure = { case: string; message: string }
type StructuralKind = "pass" | "drift" | "missing-snapshot"
type EvalIdentity = { agent: string; case: string; prompt_hash: string }
export type StructuralCaseResult = EvalIdentity & { structural: StructuralKind }
type StructuralStatus = { ok: boolean; failures: StructuralFailure[] }
export type StructuralEvalResult = StructuralStatus & { cases: StructuralCaseResult[] }
type JudgeCaseRef = { agent: string; caseId: string; caseLabel: string }
type JudgeInput = { input: string; expects: string[] }
type PromptSource = { promptPath: string; prompt: string }
type Providers = { judgeProvider: string; generatorProvider: string }
export type JudgeRequest = JudgeCaseRef & JudgeInput & PromptSource & Providers
export type JudgeCall = (request: JudgeRequest) => unknown | Promise<unknown>
type ProviderArgs = { judgeProvider?: string; generatorProvider?: string }
type EvalArgs = { evalRoot?: string; promptsRoot?: string }
export type JudgeEvalOptions = ProviderArgs & EvalArgs & { callJudge: JudgeCall }
export type JudgeCaseResult = EvalIdentity & { pass: boolean; scores: Scores }
export type JudgeEvalResult = { ok: boolean; results: JudgeCaseResult[] }
export type JudgeValidationResult = { pass: boolean; scores: Scores }
export type JudgeProviderCall = (request: JudgeRequest) => Promise<string>
type CaseBuildOk = { ok: true; value: CaseEnvelope; promptPath: string; prompt: string }
type CaseBuild = CaseBuildOk | { ok: false; message: string }
type ParsedArgs = { judgeLayer: boolean; writeSnapshots: boolean } & ProviderArgs & EvalArgs
export const EVAL_PROVIDERS: Record<string, JudgeProviderCall> = {
	mock: async (r) => JSON.stringify(Object.fromEntries(r.expects.map((a) => [a, 7]))),
	"mock-alt": async (r) => JSON.stringify(Object.fromEntries(r.expects.map((a) => [a, 8]))),
}
const sha256 = (text: string): string =>
	`sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`
const asRecord = (value: unknown): Rec | null =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : null
const errorMessage = (error: unknown): string =>
	error instanceof Error ? error.message : String(error)
export function buildEnvelope(promptPath: string, text: string, input: string): PromptEnvelope {
	return {
		path: promptPath,
		bytes: Buffer.byteLength(text, "utf8"),
		content_sha256: sha256(text),
		sections: (text.match(/^[ \t]*##\s+\S.*$/gm) ?? []).map((line) => line.trim()),
		input_bytes: Buffer.byteLength(input, "utf8"),
		input_sha256: sha256(input),
	}
}
function resolvePromptRelative(agent: string): string | null {
	if ((AGENT_NAMES as readonly string[]).includes(agent)) return `${agent}.md`
	return (STAGE_NAMES as readonly string[]).includes(agent) ? `stages/${agent}.md` : null
}
function parseCase(doc: unknown): Omit<EvalCase, "agent" | "caseId"> | string {
	const record = asRecord(doc)
	if (!record) return "case file must be a YAML mapping"
	const { input, expects, provenance } = record
	if (typeof input !== "string") return "case.input must be a string"
	if (!Array.isArray(expects) || expects.length === 0) return EXPECTS_ERROR
	if (expects.some((axis) => typeof axis !== "string" || axis.trim() === "")) return EXPECTS_ERROR
	if (typeof provenance !== "string") return "case.provenance must be a string"
	const recorded = asRecord(record.recorded)
	if (!recorded) return "case.recorded must be a mapping"
	return { input, expects: expects as string[], provenance, recorded }
}
function loadCases(evalRoot: string): { cases: EvalCase[]; failures: StructuralFailure[] } {
	const cases: EvalCase[] = []
	const failures: StructuralFailure[] = []
	if (!existsSync(evalRoot)) {
		failures.push({ case: "*", message: `eval root not found: ${evalRoot}` })
		return { cases, failures }
	}
	const ents = readdirSync(evalRoot, { withFileTypes: true })
	const dirs = ents.filter((e) => e.isDirectory() && e.name[0] !== "." && e.name !== SNAPSHOT_DIR)
	const agents = dirs.map((e) => e.name).sort()
	for (const agent of agents) {
		const agentDir = join(evalRoot, agent)
		const entries = readdirSync(agentDir)
		const files = entries.filter((name) => name.endsWith(".yaml")).sort()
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
			const parsed = parseCase(doc)
			if (typeof parsed === "string") failures.push({ case: caseLabel, message: parsed })
			else cases.push({ agent, caseId, ...parsed })
		}
	}
	return { cases, failures }
}
function buildCaseEnvelope(evalCase: EvalCase, promptsRoot: string): CaseBuild {
	const { agent, caseId, input } = evalCase
	const relative = resolvePromptRelative(agent)
	if (!relative) return { ok: false, message: `unknown agent/stage "${agent}"` }
	const enPath = join(promptsRoot, relative)
	const enText = existsSync(enPath) ? readFileSync(enPath, "utf8") : null
	if (enText === null) return { ok: false, message: `missing en prompt file: ${relative}` }
	const zhRelative = join("zh", relative)
	const zhPath = join(promptsRoot, zhRelative)
	const zhText = existsSync(zhPath) ? readFileSync(zhPath, "utf8") : null
	if (zhText === null) return { ok: false, message: `missing zh prompt file: ${zhRelative}` }
	const rootName = basename(resolve(promptsRoot))
	const en = buildEnvelope(`${rootName}/${relative}`, enText, input)
	const zh = buildEnvelope(`${rootName}/${zhRelative.replaceAll("\\", "/")}`, zhText, input)
	const prompt_hash = sha256(JSON.stringify({ en: en.content_sha256, zh: zh.content_sha256 }))
	const value: CaseEnvelope = { case: caseId, agent, prompt_hash, envelopes: { en, zh } }
	return { ok: true, promptPath: enPath, prompt: enText, value }
}
function describeDrift(actual: CaseEnvelope, expected: unknown): string {
	const exp = asRecord(asRecord(expected)?.envelopes)
	if (!exp) return "snapshot drift: expected envelope shape changed"
	for (const l of ["en", "zh"] as const) {
		const e = asRecord(exp[l])
		const a = actual.envelopes[l]
		if (!e) return `snapshot drift: snapshot missing "${l}" envelope`
		if (e.content_sha256 !== a.content_sha256) return `prompt drift (${l}): content_sha256 changed`
		if (!isDeepStrictEqual(e.sections, a.sections))
			return `section drift (${l}): structural sections changed`
		if (e.input_sha256 !== a.input_sha256) return `input drift (${l}): case input changed`
		if (!isDeepStrictEqual(e, a)) return `envelope metadata drift (${l})`
	}
	return "snapshot drift"
}
export function runStructuralEval(
	evalRoot: string = DEFAULT_EVAL_ROOT,
	promptsRoot: string = DEFAULT_PROMPTS_ROOT,
	options: { writeSnapshots?: boolean } = {},
): StructuralEvalResult {
	const loaded = loadCases(evalRoot)
	const failures = [...loaded.failures]
	const cases: StructuralCaseResult[] = []
	for (const evalCase of loaded.cases) {
		const { agent, caseId } = evalCase
		const caseLabel = `${agent}/${caseId}`
		const built = buildCaseEnvelope(evalCase, promptsRoot)
		if (!built.ok) {
			failures.push({ case: caseLabel, message: built.message })
			continue
		}
		const actual = built.value
		const base = { agent, case: caseId, prompt_hash: actual.prompt_hash }
		const snapshotPath = join(evalRoot, agent, SNAPSHOT_DIR, `${caseId}.envelope.yaml`)
		if (options.writeSnapshots) {
			mkdirSync(dirname(snapshotPath), { recursive: true })
			writeFileSync(snapshotPath, dump(actual, { lineWidth: -1, noRefs: true }), "utf8")
			cases.push({ ...base, structural: "pass" })
			continue
		}
		if (!existsSync(snapshotPath)) {
			failures.push({ case: caseLabel, message: MISSING_SNAPSHOT })
			cases.push({ ...base, structural: "missing-snapshot" })
			continue
		}
		let expected: unknown
		try {
			expected = load(readFileSync(snapshotPath, "utf8"))
		} catch (error) {
			failures.push({ case: caseLabel, message: `invalid snapshot YAML: ${errorMessage(error)}` })
			continue
		}
		if (!isDeepStrictEqual(actual, expected)) {
			failures.push({ case: caseLabel, message: describeDrift(actual, expected) })
			cases.push({ ...base, structural: "drift" })
			continue
		}
		cases.push({ ...base, structural: "pass" })
	}
	return { ok: failures.length === 0, failures, cases }
}
export function writeReport(evalRoot: string, cases: readonly StructuralCaseResult[]): string {
	const reportPath = join(evalRoot, "report.yaml")
	const rows = [...cases]
		.sort((a, b) => `${a.agent}/${a.case}`.localeCompare(`${b.agent}/${b.case}`))
		.map((row) => ({ ...row, judged: "skipped" }))
	const yaml = dump({ schema: "prompt-evals-report/1", cases: rows }, yamlOptions)
	writeFileSync(reportPath, yaml, "utf8")
	return reportPath
}
export function validateJudgeResponse(raw: unknown, expects: Axes): JudgeValidationResult {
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
	const scores: Scores = {}
	for (const axis of expects) {
		if (!(axis in record)) throw new Error(`judge response missing expected axis "${axis}"`)
		const score = record[axis]
		if (typeof score !== "number" || !Number.isFinite(score)) {
			throw new Error(`judge response axis "${axis}" is not a finite number`)
		}
		scores[axis] = score
	}
	return { pass: true, scores }
}
const normalizeProvider = (value: string | undefined): string | null =>
	(typeof value === "string" ? value.trim() : "") || null
export async function runJudgeEval(options: JudgeEvalOptions): Promise<JudgeEvalResult> {
	const judgeProvider = normalizeProvider(options.judgeProvider)
	const generatorProvider = normalizeProvider(options.generatorProvider)
	if (!judgeProvider) throw new Error("judge eval requires --judge <provider>")
	if (!generatorProvider) throw new Error("judge eval requires --generator <provider>")
	if (judgeProvider.toLowerCase() === generatorProvider.toLowerCase())
		throw new Error(`judge provider must differ from generator provider (both "${judgeProvider}")`)
	const evalRoot = options.evalRoot ?? DEFAULT_EVAL_ROOT
	const promptsRoot = options.promptsRoot ?? DEFAULT_PROMPTS_ROOT
	const loaded = loadCases(evalRoot)
	if (loaded.failures.length > 0) {
		const details = loaded.failures.map((f) => `${f.case}: ${f.message}`).join("; ")
		throw new Error(`judge eval: invalid eval data: ${details}`)
	}
	const results: JudgeCaseResult[] = []
	for (const evalCase of loaded.cases) {
		const { agent, caseId } = evalCase
		const caseLabel = `${agent}/${caseId}`
		const built = buildCaseEnvelope(evalCase, promptsRoot)
		if (!built.ok) throw new Error(`judge eval: ${caseLabel}: ${built.message}`)
		const request: JudgeRequest = {
			...{ agent, caseId, caseLabel, input: evalCase.input, expects: evalCase.expects },
			...{ promptPath: built.promptPath, prompt: built.prompt, judgeProvider, generatorProvider },
		}
		try {
			const validated = validateJudgeResponse(await options.callJudge(request), evalCase.expects)
			const row = { agent, case: caseId, prompt_hash: built.value.prompt_hash }
			results.push({ ...row, ...validated })
		} catch (error) {
			throw new Error(`judge eval failed for ${caseLabel}: ${errorMessage(error)}`)
		}
	}
	return { ok: true, results }
}
function applyValueFlag(parsed: ParsedArgs, flag: string, value: string): void {
	if (flag === "--generator") {
		parsed.judgeLayer = true
		parsed.generatorProvider = value
	} else if (flag === "--eval-root") parsed.evalRoot = value
	else parsed.promptsRoot = value
}
function parseArgs(args: readonly string[]): ParsedArgs {
	const parsed: ParsedArgs = { judgeLayer: false, writeSnapshots: false }
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]
		const next = args[i + 1]
		if (arg === "--write-snapshots") parsed.writeSnapshots = true
		else if (arg === "--judge") {
			parsed.judgeLayer = true
			if (next?.startsWith("--") !== false) continue
			parsed.judgeProvider = next
			i++
		} else if (/^--(generator|eval-root|prompts-root)$/.test(String(arg))) {
			if (next?.startsWith("--") !== false) throw new Error(`missing value for ${arg}`)
			applyValueFlag(parsed, String(arg), next)
			i++
		} else throw new Error(`unknown argument: ${String(arg)}`)
	}
	return parsed
}
function providerCall(name: string): JudgeProviderCall {
	const base = EVAL_PROVIDERS[name]
	const available = Object.keys(EVAL_PROVIDERS).join(", ")
	if (!base)
		throw new Error(`unknown provider "${name}" (available offline providers: ${available})`)
	const fixture = process.env.PROMPT_EVAL_JUDGE_RESPONSE
	return fixture !== undefined ? async () => fixture : base
}
const yamlOptions = { lineWidth: -1, noRefs: true }
function runStructuralCli(parsed: ParsedArgs, evalRoot: string, promptsRoot: string): void {
	const result = runStructuralEval(evalRoot, promptsRoot, { writeSnapshots: parsed.writeSnapshots })
	if (existsSync(evalRoot) && result.cases.length > 0) writeReport(evalRoot, result.cases)
	if (!result.ok) {
		for (const f of result.failures) console.error(`prompt-eval: FAIL ${f.case}: ${f.message}`)
		console.error(`prompt-eval: ${result.failures.length} failure(s) (structural)`)
		process.exitCode = 1
		return
	}
	const verb = parsed.writeSnapshots ? "wrote snapshots and report for" : "pass"
	process.stdout.write(`prompt-eval: ${result.cases.length} cases ${verb}\n`)
}
async function main(): Promise<void> {
	const parsed = parseArgs(process.argv.slice(2))
	const evalRoot = parsed.evalRoot ? resolve(parsed.evalRoot) : DEFAULT_EVAL_ROOT
	const promptsRoot = parsed.promptsRoot ? resolve(parsed.promptsRoot) : DEFAULT_PROMPTS_ROOT
	if (!parsed.judgeLayer) return runStructuralCli(parsed, evalRoot, promptsRoot)
	const callJudge: JudgeCall = (request) => providerCall(request.judgeProvider)(request)
	const result = await runJudgeEval({ ...parsed, callJudge, evalRoot, promptsRoot })
	for (const row of result.results) {
		process.stdout.write(
			`prompt-eval[judge]: ${row.agent}/${row.case} ${row.pass ? "pass" : "fail"} ${JSON.stringify(row.scores)}\n`,
		)
	}
	process.stdout.write(`prompt-eval: ${result.results.length} cases judged\n`)
}
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(SCRIPT_PATH)) {
	main().catch((error: unknown) => {
		console.error(`prompt-eval: ${errorMessage(error)}`)
		process.exitCode = 1
	})
}
