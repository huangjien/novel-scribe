import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const CLI = join(process.cwd(), "packages", "cli", "novel.ts")

describe("novel write CLI", () => {
	let tmpDir = ""

	afterEach(() => {
		if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
	})

	it("opens the editor, marks the chapter drafted on save, and writes status + HTML", () => {
		tmpDir = join(tmpdir(), `novel-cli-write-${Date.now()}-${Math.random().toString(36).slice(2)}`)
		mkdirSync(tmpDir, { recursive: true })
		const editor = join(tmpDir, "editor.sh")
		writeFileSync(editor, '#!/bin/sh\nsleep 0.02\nprintf "\\n" >> "$1"\n', "utf8")
		chmodSync(editor, 0o755)
		const result = spawnSync(
			process.execPath,
			["--experimental-strip-types", CLI, "write", "--repo", tmpDir],
			{
				encoding: "utf8",
				env: { ...process.env, VISUAL: editor, EDITOR: editor, NOVEL_NO_OPEN: "1" },
			},
		)
		expect(result.status).toBe(0)
		const chapter = join(tmpDir, "chapters", "0001.md")
		expect(existsSync(chapter)).toBe(true)
		expect(readFileSync(chapter, "utf8")).toMatch(/status:\s*"?drafted"?/)
		expect(existsSync(join(tmpDir, "state", "project-status.yaml"))).toBe(true)
		expect(result.stdout).toContain("status: drafted")
		expect(result.stdout).toContain("html:")
	})
})
