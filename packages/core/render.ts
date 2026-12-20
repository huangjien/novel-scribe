import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { atomicWriteTextFile } from "./fs.ts"

export interface StepArtifact {
	readonly path: string
	readonly kind: "markdown" | "yaml" | "json" | "html" | "text"
}

export interface StepSection {
	readonly heading: string
	readonly body: string
}

export interface StepResult {
	readonly schema_version: number
	readonly run_id: string
	readonly step: string
	readonly project: string
	readonly status: "ok" | "failed" | "waiting_for_author"
	readonly summary: string
	readonly inputs: Readonly<Record<string, unknown>>
	readonly artifacts: readonly StepArtifact[]
	readonly sections: readonly StepSection[]
	readonly quality?: unknown
	readonly warnings: readonly string[]
	readonly next_actions: readonly string[]
	readonly generated_at?: string
}

export interface RenderOptions {
	readonly templatesRoot?: string
	readonly projectRepo?: string
}

export interface StepOutputPaths {
	readonly json_path: string
	readonly html_path: string
	readonly browser_error?: string
}

export class RenderError extends Error {
	readonly code: string
	constructor(code: string, message: string) {
		super(message)
		this.name = "RenderError"
		this.code = code
	}
}

const DEFAULT_TEMPLATES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../templates")
const SAFE_NAME = /^[A-Za-z0-9._-]+$/

export function escapeHtml(value: unknown): string {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;")
}

function textToHtml(value: string): string {
	return escapeHtml(value).replace(/\r?\n/g, "<br>")
}

function renderTemplate(template: string, slots: Readonly<Record<string, string>>): string {
	return template.replace(
		/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
		(_match, key: string) => slots[key] ?? "",
	)
}

function readTemplate(path: string, fallback: string): string {
	return existsSync(path) ? readFileSync(path, "utf8") : fallback
}

function renderArtifacts(artifacts: readonly StepArtifact[]): string {
	if (artifacts.length === 0) return '<p class="muted">No artifacts.</p>'
	return `<ul>${artifacts
		.map(
			(artifact) =>
				`<li><code>${escapeHtml(artifact.path)}</code> (${escapeHtml(artifact.kind)})</li>`,
		)
		.join("")}</ul>`
}

function renderSections(sections: readonly StepSection[]): string {
	if (sections.length === 0) return '<p class="muted">No sections.</p>'
	return sections
		.map(
			(section) =>
				`<section><h2>${escapeHtml(section.heading)}</h2><p>${textToHtml(section.body)}</p></section>`,
		)
		.join("")
}

function renderList(items: readonly string[]): string {
	if (items.length === 0) return '<p class="muted">None.</p>'
	return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
}

function renderQuality(quality: unknown): string {
	if (quality === undefined || quality === null) return ""
	return `<section><h2>Quality</h2><pre>${escapeHtml(
		typeof quality === "string" ? quality : JSON.stringify(quality, null, 2),
	)}</pre></section>`
}

function resolveStepTemplate(step: string, options: RenderOptions): string {
	const projectTemplate = options.projectRepo
		? join(resolve(options.projectRepo), "templates", "steps", `${step}.html`)
		: null
	if (projectTemplate && existsSync(projectTemplate)) return readFileSync(projectTemplate, "utf8")
	const root = options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT
	return readTemplate(
		join(root, "steps", `${step}.html`),
		"<section><h1>{{title}}</h1><p>{{summary}}</p>{{sections}}{{artifacts}}</section>",
	)
}

export function renderStepHtml(
	step: string,
	result: StepResult,
	options: RenderOptions = {},
): string {
	if (!SAFE_NAME.test(step)) throw new RenderError("INVALID_STEP", `invalid step name: ${step}`)
	const root = options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT
	const layout = readTemplate(
		join(root, "layout.html"),
		'<!doctype html><html><head><meta charset="utf-8"><title>{{title}}</title></head><body>{{content}}</body></html>',
	)
	const stepTemplate = resolveStepTemplate(step, options)
	const slots: Record<string, string> = {
		title: escapeHtml(`novel ${step} · ${result.run_id}`),
		step: escapeHtml(step),
		run_id: escapeHtml(result.run_id),
		project: escapeHtml(result.project),
		status: escapeHtml(result.status),
		summary: escapeHtml(result.summary),
		sections: renderSections(result.sections),
		artifacts: renderArtifacts(result.artifacts),
		warnings: renderList(result.warnings),
		next_actions: renderList(result.next_actions),
		quality: renderQuality(result.quality),
		generated_at: escapeHtml(result.generated_at ?? new Date().toISOString()),
	}
	const content = renderTemplate(stepTemplate, slots)
	return renderTemplate(layout, { ...slots, content })
}

export async function writeStepOutput(
	repo: string,
	result: StepResult,
	options: RenderOptions & { readonly openBrowser?: (path: string) => void | Promise<void> } = {},
): Promise<StepOutputPaths> {
	if (!SAFE_NAME.test(result.run_id)) {
		throw new RenderError("INVALID_RUN_ID", `invalid run id: ${result.run_id}`)
	}
	if (!SAFE_NAME.test(result.step)) {
		throw new RenderError("INVALID_STEP", `invalid step name: ${result.step}`)
	}
	const dir = join(resolve(repo), "state", "runs", result.run_id)
	const jsonPath = join(dir, `${result.step}.json`)
	const htmlPath = join(dir, `${result.step}.html`)
	atomicWriteTextFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`)
	atomicWriteTextFile(
		htmlPath,
		renderStepHtml(result.step, result, { ...options, projectRepo: repo }),
	)
	const paths: StepOutputPaths = { json_path: jsonPath, html_path: htmlPath }
	if (!options.openBrowser) return paths
	try {
		await options.openBrowser(htmlPath)
		return paths
	} catch (error) {
		return { ...paths, browser_error: error instanceof Error ? error.message : String(error) }
	}
}
