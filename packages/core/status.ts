import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	unlinkSync,
} from "node:fs"
import { basename, join, resolve } from "node:path"
import * as yaml from "js-yaml"
import { atomicWriteTextFile } from "./fs.ts"
import { parseFrontmatter, WORKFLOW_STATUSES, type WorkflowStatus } from "./workflow/status.ts"

export const PROJECT_STATUS_PATH = "state/project-status.yaml"
export const PROJECT_STATUS_SCHEMA_VERSION = 1

export type ProjectPhaseStatus = "planning" | "drafting" | "reviewing" | "completed" | "paused"
export type VolumeStatus = "planned" | "drafting" | "reviewing" | "completed" | "paused"
export type RunStatus = "running" | "waiting_for_author" | "done" | "failed"

export interface CurrentRunInfo {
	readonly id: string
	readonly step: string
	readonly status: RunStatus
	readonly adapter: string
	readonly started_at: string
	readonly finished_at: string | null
	readonly error: string | null
}

export interface QualitySummary {
	readonly score: number | null
	readonly verdict: string
	readonly report: string
}

export interface ChapterStatusEntry {
	readonly volume: string
	readonly file: string
	readonly status: WorkflowStatus | string
	readonly word_count: number
	readonly quality: QualitySummary | null
	readonly updated_at: string
}

export interface VolumeStatusEntry {
	readonly title: string
	readonly status: VolumeStatus
	readonly chapter_range: readonly string[]
	readonly current_chapter: string | null
	readonly counts: Record<string, number>
}

export interface ProjectStatusFile {
	readonly schema_version: number
	readonly project: {
		readonly id: string
		readonly title: string
		readonly status: ProjectPhaseStatus
		readonly active_volume: string
		readonly current_chapter: string | null
		readonly updated_at: string
		readonly counts: Record<string, number>
	}
	readonly volumes: Record<string, VolumeStatusEntry>
	readonly chapters: Record<string, ChapterStatusEntry>
	readonly current_run: CurrentRunInfo | null
}

export interface VolumeConfig {
	readonly id: string
	readonly title: string
	readonly chapter_range: readonly string[]
}

export interface BuildStatusOptions {
	readonly now?: Date
	readonly currentRun?: CurrentRunInfo | null
}

export class StatusError extends Error {
	readonly code: string
	constructor(code: string, message: string) {
		super(message)
		this.name = "StatusError"
		this.code = code
	}
}

const TERMINAL: Readonly<Record<string, true>> = { approved: true, canonized: true }
const REVIEW_STATES: Readonly<Record<string, true>> = {
	edited: true,
	continuity_check: true,
	reviewing: true,
	revision_required: true,
}
const CJK_RE = /[\u3400-\u9fff]/g
const CHAPTER_FILE_RE = /^(\d{4})\.md$/

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null
}

function emptyCounts(): Record<string, number> {
	const counts: Record<string, number> = {}
	for (const status of WORKFLOW_STATUSES) counts[status] = 0
	return counts
}

function countWords(body: string): number {
	const cjk = body.match(CJK_RE)?.length ?? 0
	const latin = body.replace(CJK_RE, " ").trim().split(/\s+/).filter(Boolean).length
	return cjk + latin
}

function inferTitle(repo: string): string {
	const premise = join(repo, "story", "premise.md")
	if (existsSync(premise)) {
		const line = readFileSync(premise, "utf8")
			.split(/\r?\n/)
			.map((item) => item.replace(/^#+\s*/, "").trim())
			.find((item) => item.length > 0)
		if (line) return line
	}
	return basename(resolve(repo))
}

function parseVolumeEntry(item: unknown, path: string): VolumeConfig {
	const entry = asRecord(item)
	if (!entry || typeof entry.id !== "string" || entry.id.trim().length === 0) {
		throw new StatusError("VOLUMES_INVALID", `${path}: each volume needs a non-empty id`)
	}
	const range = entry.chapter_range
	const invalidRange =
		range !== undefined &&
		(!Array.isArray(range) || range.some((value) => typeof value !== "string"))
	if (invalidRange) {
		throw new StatusError(
			"VOLUMES_INVALID",
			`${path}: chapter_range for ${entry.id} must be an array of chapter ids`,
		)
	}
	return {
		id: entry.id,
		title: typeof entry.title === "string" ? entry.title : entry.id,
		chapter_range: Array.isArray(range) ? (range as string[]) : [],
	}
}

function parseVolumesDocument(parsed: unknown, path: string): readonly VolumeConfig[] {
	const rawVolumes = asRecord(parsed)?.volumes
	if (!Array.isArray(rawVolumes) || rawVolumes.length === 0) {
		throw new StatusError("VOLUMES_INVALID", `${path} must contain a non-empty volumes array`)
	}
	return rawVolumes.map((item) => parseVolumeEntry(item, path))
}

function readVolumeConfigs(repo: string): readonly VolumeConfig[] {
	const path = join(repo, "story", "volumes.yaml")
	if (!existsSync(path)) return [{ id: "main", title: "main", chapter_range: [] }]
	let parsed: unknown
	try {
		parsed = yaml.load(readFileSync(path, "utf8"))
	} catch (error) {
		throw new StatusError(
			"VOLUMES_INVALID",
			`cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
	return parseVolumesDocument(parsed, path)
}

function readQualitySummary(repo: string, chapterId: string): QualitySummary | null {
	const relative = `state/quality/chapter-${chapterId}.yaml`
	const path = join(repo, relative)
	if (!existsSync(path)) return null
	try {
		const record = asRecord(yaml.load(readFileSync(path, "utf8")))
		if (!record) return null
		return {
			score: typeof record.score === "number" ? record.score : null,
			verdict: typeof record.verdict === "string" ? record.verdict : "unknown",
			report: relative,
		}
	} catch {
		return null
	}
}

function chapterStatus(frontmatter: Record<string, unknown>): WorkflowStatus | string {
	const value = frontmatter.status
	return typeof value === "string" && value.length > 0 ? value : "planned"
}

function listChapters(
	repo: string,
	now: Date,
): readonly (ChapterStatusEntry & { readonly id: string })[] {
	const dir = join(repo, "chapters")
	if (!existsSync(dir)) return []
	const entries: (ChapterStatusEntry & { readonly id: string })[] = []
	for (const name of readdirSync(dir).sort()) {
		const match = CHAPTER_FILE_RE.exec(name)
		if (!match) continue
		const id = match[1] ?? name.slice(0, -3)
		const fullPath = join(dir, name)
		const parsed = parseFrontmatter(readFileSync(fullPath, "utf8"))
		const frontmatter = parsed.frontmatter as Record<string, unknown>
		entries.push({
			id,
			volume: "main",
			file: `chapters/${name}`,
			status: chapterStatus(frontmatter),
			word_count: countWords(parsed.body),
			quality: readQualitySummary(repo, id),
			updated_at: now.toISOString(),
		})
	}
	return entries
}

function assignVolume(chapterId: string, volumes: readonly VolumeConfig[]): string {
	for (const volume of volumes) {
		if (volume.chapter_range.length >= 2) {
			const start = volume.chapter_range[0]
			const end = volume.chapter_range[1]
			if (start !== undefined && end !== undefined && chapterId >= start && chapterId <= end) {
				return volume.id
			}
		}
	}
	return volumes[0]?.id ?? "main"
}

function deriveVolumeStatus(chapters: readonly { status: string }[]): VolumeStatus {
	if (chapters.length === 0) return "planned"
	if (chapters.every((chapter) => TERMINAL[chapter.status] === true)) return "completed"
	if (chapters.every((chapter) => REVIEW_STATES[chapter.status] === true)) return "reviewing"
	return "drafting"
}

function deriveProjectStatus(volumes: readonly VolumeStatusEntry[]): ProjectPhaseStatus {
	if (volumes.length === 0) return "planning"
	if (volumes.every((volume) => volume.status === "completed")) return "completed"
	if (volumes.some((volume) => volume.status === "reviewing")) return "reviewing"
	return "drafting"
}

function countStatuses(chapters: readonly { status: string }[]): Record<string, number> {
	const counts = emptyCounts()
	for (const chapter of chapters) counts[chapter.status] = (counts[chapter.status] ?? 0) + 1
	return counts
}

function readStatusFile(repo: string): ProjectStatusFile | null {
	const path = join(repo, PROJECT_STATUS_PATH)
	if (!existsSync(path)) return null
	try {
		const parsed = asRecord(yaml.load(readFileSync(path, "utf8")))
		if (!parsed) return null
		return parsed as unknown as ProjectStatusFile
	} catch {
		return null
	}
}

function stableJson(value: unknown): string {
	return JSON.stringify(value, null, 2)
}

type ChapterRecord = ChapterStatusEntry & { readonly id: string }

function buildVolumeEntry(
	config: VolumeConfig,
	chapters: readonly ChapterRecord[],
): VolumeStatusEntry {
	const members = chapters.filter((chapter) => chapter.volume === config.id)
	const first = members[0]?.id ?? ""
	const last = members[members.length - 1]?.id ?? ""
	const range =
		config.chapter_range.length > 0 ? config.chapter_range : members.length > 0 ? [first, last] : []
	const current = members.find((chapter) => TERMINAL[chapter.status] !== true) ?? members.at(-1)
	return {
		title: config.title,
		status: deriveVolumeStatus(members),
		chapter_range: range,
		current_chapter: current?.id ?? null,
		counts: countStatuses(members),
	}
}

function buildChapterMap(
	rawChapters: readonly ChapterRecord[],
	configs: readonly VolumeConfig[],
): Record<string, ChapterStatusEntry> {
	const chapters: Record<string, ChapterStatusEntry> = {}
	for (const chapter of rawChapters) {
		const { id, ...entry } = chapter
		chapters[id] = { ...entry, volume: assignVolume(id, configs) }
	}
	return chapters
}

function currentChapterId(chapters: Record<string, ChapterStatusEntry>): string | null {
	return (
		Object.entries(chapters).find(([, chapter]) => TERMINAL[chapter.status] !== true)?.[0] ??
		Object.keys(chapters).at(-1) ??
		null
	)
}

export function buildProjectStatus(
	repo: string,
	options: BuildStatusOptions = {},
): ProjectStatusFile {
	const root = resolve(repo)
	const now = options.now ?? new Date()
	const volumesConfig = readVolumeConfigs(root)
	const rawChapters = listChapters(root, now).map((chapter) => ({
		...chapter,
		volume: assignVolume(chapter.id, volumesConfig),
	}))
	const volumes: Record<string, VolumeStatusEntry> = {}
	for (const config of volumesConfig) volumes[config.id] = buildVolumeEntry(config, rawChapters)
	const chapters = buildChapterMap(rawChapters, volumesConfig)
	const currentChapter = currentChapterId(chapters)
	const previous = readStatusFile(root)
	const activeVolume =
		currentChapter !== null
			? assignVolume(currentChapter, volumesConfig)
			: (volumesConfig[0]?.id ?? "main")
	const projectStatus: ProjectPhaseStatus =
		previous?.project.status === "paused" ? "paused" : deriveProjectStatus(Object.values(volumes))
	const currentRun =
		options.currentRun !== undefined ? options.currentRun : (previous?.current_run ?? null)
	return {
		schema_version: PROJECT_STATUS_SCHEMA_VERSION,
		project: {
			id: previous?.project.id ?? basename(root),
			title: previous?.project.title ?? inferTitle(root),
			status: projectStatus,
			active_volume: activeVolume,
			current_chapter: currentChapter,
			updated_at: now.toISOString(),
			counts: countStatuses(Object.values(chapters)),
		},
		volumes,
		chapters,
		current_run: currentRun,
	}
}

function withStatusLock<T>(repo: string, fn: () => T): T {
	const lockPath = join(repo, "state", ".project-status.lock")
	mkdirSync(join(repo, "state"), { recursive: true })
	let fd: number
	try {
		fd = openSync(lockPath, "wx")
	} catch {
		throw new StatusError("STATUS_LOCKED", `project status is locked by ${lockPath}`)
	}
	try {
		return fn()
	} finally {
		closeSync(fd)
		if (existsSync(lockPath)) unlinkSync(lockPath)
	}
}

export function writeProjectStatus(repo: string, status: ProjectStatusFile): void {
	const root = resolve(repo)
	const path = join(root, PROJECT_STATUS_PATH)
	withStatusLock(root, () => {
		atomicWriteTextFile(path, yaml.dump(status, { lineWidth: -1, noRefs: true }))
	})
}

export function rebuildProjectStatus(
	repo: string,
	options: BuildStatusOptions = {},
): ProjectStatusFile {
	const root = resolve(repo)
	const status = buildProjectStatus(root, options)
	writeProjectStatus(root, status)
	return status
}

export function readProjectStatus(repo: string): ProjectStatusFile | null {
	return readStatusFile(resolve(repo))
}

export function updateCurrentRun(
	repo: string,
	run: CurrentRunInfo | null,
	now = new Date(),
): ProjectStatusFile {
	const root = resolve(repo)
	const status = buildProjectStatus(root, { now, currentRun: run })
	writeProjectStatus(root, status)
	return status
}

export function formatStatusJson(status: ProjectStatusFile | null): string {
	return stableJson(status)
}
