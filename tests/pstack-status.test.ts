import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import * as yaml from "js-yaml"
import { afterEach, describe, expect, it } from "vitest"
import {
	buildProjectStatus,
	PROJECT_STATUS_PATH,
	readProjectStatus,
	rebuildProjectStatus,
	StatusError,
} from "../packages/core/status.ts"

const tempDirs: string[] = []

function makeRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-status-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	mkdirSync(join(dir, "story"), { recursive: true })
	mkdirSync(join(dir, "state", "quality"), { recursive: true })
	return dir
}

function writeChapter(repo: string, id: string, status: string, body: string): void {
	writeFileSync(
		join(repo, "chapters", `${id}.md`),
		`---\nchapter: ${Number(id)}\nstatus: ${status}\n---\n\n${body}\n`,
		"utf8",
	)
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("project status file", () => {
	it("builds project, volume, and chapter status from the novel repo", () => {
		const repo = makeRepo()
		writeFileSync(join(repo, "story", "premise.md"), "# Harbor Light\nA storm story.\n", "utf8")
		writeFileSync(
			join(repo, "story", "volumes.yaml"),
			yaml.dump({
				volumes: [
					{ id: "v1", title: "Volume One", chapter_range: ["0001", "0001"] },
					{ id: "v2", title: "Volume Two", chapter_range: ["0002", "0002"] },
				],
			}),
			"utf8",
		)
		writeChapter(repo, "0001", "approved", "hello world")
		writeChapter(repo, "0002", "drafted", "中文内容")
		writeFileSync(
			join(repo, "state", "quality", "chapter-0001.yaml"),
			yaml.dump({ score: 86, verdict: "pass" }),
			"utf8",
		)

		const status = buildProjectStatus(repo, { now: new Date("2026-12-20T10:00:00Z") })
		expect(status.schema_version).toBe(1)
		expect(status.project.id).toBe(basename(repo))
		expect(status.project.title).toBe("Harbor Light")
		expect(status.project.status).toBe("drafting")
		expect(status.project.current_chapter).toBe("0002")
		expect(status.project.active_volume).toBe("v2")
		expect(status.volumes.v1?.status).toBe("completed")
		expect(status.volumes.v2?.status).toBe("drafting")
		expect(status.volumes.v2?.current_chapter).toBe("0002")
		expect(status.chapters["0001"]?.volume).toBe("v1")
		expect(status.chapters["0001"]?.quality).toEqual({
			score: 86,
			verdict: "pass",
			report: "state/quality/chapter-0001.yaml",
		})
		expect(status.chapters["0002"]?.word_count).toBe(4)
	})

	it("defaults to a main volume when volumes.yaml is absent and rebuilds idempotently", () => {
		const repo = makeRepo()
		writeChapter(repo, "0001", "planned", "one")
		const now = new Date("2026-12-20T10:00:00Z")
		const first = rebuildProjectStatus(repo, { now })
		expect(first.volumes.main?.status).toBe("drafting")
		expect(existsSync(join(repo, PROJECT_STATUS_PATH))).toBe(true)
		const onDisk = readProjectStatus(repo)
		expect(onDisk?.chapters["0001"]?.status).toBe("planned")
		const second = rebuildProjectStatus(repo, { now })
		expect(second).toEqual(first)
		expect(readFileSync(join(repo, PROJECT_STATUS_PATH), "utf8")).toContain("schema_version: 1")
	})

	it("preserves paused project status and current run across rebuilds", () => {
		const repo = makeRepo()
		writeChapter(repo, "0001", "drafted", "one")
		const initial = rebuildProjectStatus(repo)
		const paused = { ...initial, project: { ...initial.project, status: "paused" as const } }
		writeFileSync(join(repo, PROJECT_STATUS_PATH), yaml.dump(paused), "utf8")
		const pausedRebuild = rebuildProjectStatus(repo)
		expect(pausedRebuild.project.status).toBe("paused")

		const run = {
			id: "run-1",
			step: "write",
			status: "running" as const,
			adapter: "cli",
			started_at: "2026-12-20T10:00:00Z",
			finished_at: null,
			error: null,
		}
		const withRun = rebuildProjectStatus(repo, { currentRun: run })
		expect(withRun.current_run).toEqual(run)
		expect(rebuildProjectStatus(repo).current_run).toEqual(run)
	})

	it("rejects invalid volumes.yaml", () => {
		const repo = makeRepo()
		writeFileSync(join(repo, "story", "volumes.yaml"), "volumes: []\n", "utf8")
		expect(() => buildProjectStatus(repo)).toThrow(StatusError)
	})

	it("marks a volume for review when all its chapters are in review states", () => {
		const repo = makeRepo()
		writeChapter(repo, "0001", "reviewing", "one")
		const status = buildProjectStatus(repo)
		expect(status.volumes.main?.status).toBe("reviewing")
		expect(status.project.status).toBe("reviewing")
	})
})
