import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { rebuildProjectStatus } from "../packages/core/status.ts"
import { renderStaticStatusHtml, startStatusServer } from "../packages/core/status-server.ts"

const tempDirs: string[] = []

function tempRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "pstack-server-"))
	tempDirs.push(dir)
	mkdirSync(join(dir, "chapters"), { recursive: true })
	writeFileSync(
		join(dir, "chapters", "0001.md"),
		"---\nchapter: 1\nstatus: drafted\n---\n\nchapter prose\n",
		"utf8",
	)
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe("simple HTML status server", () => {
	it("serves the dashboard, script, and JSON status API", async () => {
		const repo = tempRepo()
		rebuildProjectStatus(repo)
		const server = await startStatusServer({ repo, port: 0 })
		try {
			const html = await fetch(`${server.url}/`)
			expect(await html.text()).toContain("novel status")
			const js = await fetch(`${server.url}/status.js`)
			expect(await js.text()).toContain("POLL_MS")
			const api = await fetch(`${server.url}/api/status`)
			const body = (await api.json()) as {
				initialized: boolean
				status: { project: { current_chapter: string }; chapters: Record<string, unknown> }
			}
			expect(body.initialized).toBe(true)
			expect(body.status.project.current_chapter).toBe("0001")
			expect(body.status.chapters["0001"]).toBeDefined()
		} finally {
			await server.close()
		}
	})

	it("reports an uninitialized project without throwing", async () => {
		const repo = tempRepo()
		const server = await startStatusServer({ repo, port: 0 })
		try {
			const response = await fetch(`${server.url}/api/status`)
			const body = (await response.json()) as { initialized: boolean; reason: string }
			expect(body.initialized).toBe(false)
			expect(body.reason).toContain("project-status.yaml")
		} finally {
			await server.close()
		}
	})

	it("renders a static HTML snapshot with embedded status", () => {
		const repo = tempRepo()
		rebuildProjectStatus(repo)
		const html = renderStaticStatusHtml(repo)
		expect(html).toContain("window.__NOVEL_STATUS__")
		expect(html).toContain('"initialized":true')
		expect(html).toContain("0001")
	})
})
