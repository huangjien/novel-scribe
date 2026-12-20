import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { composeSceneContext } from "../extensions/novel/context.ts"
import {
	appendRecapEntry,
	RECAP_MAX_CONTEXT_CHARS,
	RECAP_MAX_ENTRY_CHARS,
	readRecapTail,
	summarizeProseForRecap,
} from "../extensions/novel/recap.ts"

let sandbox: string
beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "pi-novel-scribe-recap-"))
})
afterEach(() => {
	rmSync(sandbox, { recursive: true, force: true })
})

describe("summarizeProseForRecap", () => {
	it("strips @scene markers and collapses whitespace", () => {
		const prose =
			"@scene id=opening pov=sara\n\nSara   walked\n\nthe corridor.\n@scene id=next pov=john\nJohn followed."
		expect(summarizeProseForRecap(prose)).toBe("Sara walked the corridor. John followed.")
	})

	it("returns short text unchanged", () => {
		expect(summarizeProseForRecap("A short chapter summary.")).toBe("A short chapter summary.")
	})

	it("returns empty string for empty or marker-only prose", () => {
		expect(summarizeProseForRecap("")).toBe("")
		expect(summarizeProseForRecap("  \n\t ")).toBe("")
		expect(summarizeProseForRecap("@scene id=opening pov=sara\n")).toBe("")
	})

	it("caps long English prose at a sentence boundary when available", () => {
		const first =
			"Sara walked the dark corridor and found the hidden letter that John had left there."
		const long = `${first} ${"word ".repeat(80)}`
		const summary = summarizeProseForRecap(long)
		expect(first.length).toBeGreaterThanOrEqual(RECAP_MAX_ENTRY_CHARS * 0.4)
		expect(summary).toBe(first)
		expect(summary.length).toBeLessThanOrEqual(RECAP_MAX_ENTRY_CHARS)
	})

	it("caps long English prose at a word boundary with an ellipsis when no sentence terminator qualifies", () => {
		const long = "alpha ".repeat(80).trim()
		const summary = summarizeProseForRecap(long)
		expect(summary.length).toBeLessThanOrEqual(RECAP_MAX_ENTRY_CHARS)
		expect(summary.endsWith("…")).toBe(true)
		expect(long.startsWith(summary.slice(0, -1))).toBe(true)
		expect(summary.slice(0, -1).endsWith(" ")).toBe(false)
	})

	it("caps long CJK prose without spaces at the hard boundary", () => {
		const long = "汉字测试".repeat(80)
		const summary = summarizeProseForRecap(long)
		expect(summary.length).toBe(RECAP_MAX_ENTRY_CHARS)
		expect(summary.endsWith("…")).toBe(true)
		expect(long.startsWith(summary.slice(0, -1))).toBe(true)
	})

	it("cuts at a CJK sentence terminator", () => {
		const first = `${"山河".repeat(45)}。`
		const long = `${first}${"余下".repeat(60)}`
		const summary = summarizeProseForRecap(long)
		expect(first.length).toBeGreaterThanOrEqual(RECAP_MAX_ENTRY_CHARS * 0.4)
		expect(first.length).toBeLessThanOrEqual(RECAP_MAX_ENTRY_CHARS)
		expect(summary).toBe(first)
	})
})

describe("appendRecapEntry", () => {
	it("creates story/recap.md with a header and the chapter section", () => {
		const recapPath = appendRecapEntry(sandbox, 1, "Sara finds the letter.")
		expect(recapPath).toBe(join(sandbox, "story", "recap.md"))
		const content = readFileSync(recapPath as string, "utf8")
		expect(content).toBe("# Story Recap\n\n## Chapter 1\nSara finds the letter.\n")
	})

	it("uses ? when chapter number is null", () => {
		const recapPath = appendRecapEntry(sandbox, null, "An unknown chapter.")
		const content = readFileSync(recapPath as string, "utf8")
		expect(content).toContain("## Chapter ?\nAn unknown chapter.\n")
	})

	it("preserves pre-existing content and appends later chapters", () => {
		const storyDir = join(sandbox, "story")
		mkdirSync(storyDir, { recursive: true })
		const recapPath = join(storyDir, "recap.md")
		const original = "# Story Recap\n\n## Chapter 1\nHuman-edited summary without trailing newline."
		writeFileSync(recapPath, original, "utf8")

		appendRecapEntry(sandbox, 2, "Chapter two summary.")

		const content = readFileSync(recapPath, "utf8")
		expect(content.startsWith(`${original}\n`)).toBe(true)
		expect(content).toContain("## Chapter 2\nChapter two summary.\n")
	})

	it("caps a summary longer than 200 chars", () => {
		const long = "word ".repeat(100).trim()
		const recapPath = appendRecapEntry(sandbox, 3, long)
		const content = readFileSync(recapPath as string, "utf8")
		const body = content.split("## Chapter 3\n")[1]?.trim() ?? ""
		expect(body.length).toBeGreaterThan(0)
		expect(body.length).toBeLessThanOrEqual(RECAP_MAX_ENTRY_CHARS)
		expect(body.endsWith("…")).toBe(true)
	})

	it("returns null and writes nothing for empty summaries", () => {
		expect(appendRecapEntry(sandbox, 1, "   \n ")).toBeNull()
		expect(existsSync(join(sandbox, "story", "recap.md"))).toBe(false)
	})
})

describe("readRecapTail", () => {
	it("returns null when the recap file is missing", () => {
		expect(readRecapTail(sandbox)).toBeNull()
	})

	it("returns null when the recap file is empty or whitespace", () => {
		const storyDir = join(sandbox, "story")
		mkdirSync(storyDir, { recursive: true })
		writeFileSync(join(storyDir, "recap.md"), "  \n\n ", "utf8")
		expect(readRecapTail(sandbox)).toBeNull()
	})

	it("returns the trimmed full content when shorter than the limit", () => {
		const storyDir = join(sandbox, "story")
		mkdirSync(storyDir, { recursive: true })
		writeFileSync(join(storyDir, "recap.md"), "\n# Story Recap\n\nShort.\n", "utf8")
		expect(readRecapTail(sandbox)).toBe("# Story Recap\n\nShort.")
	})

	it("returns at most the last 800 chars when the file is long", () => {
		const storyDir = join(sandbox, "story")
		mkdirSync(storyDir, { recursive: true })
		const body = `${"older ".repeat(200)}TAIL_MARKER`
		writeFileSync(join(storyDir, "recap.md"), body, "utf8")
		const tail = readRecapTail(sandbox)
		expect(tail).not.toBeNull()
		expect((tail as string).length).toBe(RECAP_MAX_CONTEXT_CHARS)
		expect((tail as string).endsWith("TAIL_MARKER")).toBe(true)
	})
})

describe("composeSceneContext recap", () => {
	it("sets recapTail from story/recap.md when present", () => {
		const chaptersDir = join(sandbox, "chapters")
		mkdirSync(chaptersDir, { recursive: true })
		const chapterPath = join(chaptersDir, "0005.md")
		writeFileSync(
			chapterPath,
			"---\nchapter: 5\nstatus: planned\n---\n\n@scene id=a pov:sara\nProse.\n",
			"utf8",
		)
		const storyDir = join(sandbox, "story")
		mkdirSync(storyDir, { recursive: true })
		writeFileSync(
			join(storyDir, "recap.md"),
			"# Story Recap\n\n## Chapter 1\nSara finds the letter.\n",
			"utf8",
		)

		const ctx = composeSceneContext({ chapterPath, cwd: sandbox, novelRepo: sandbox })
		expect(ctx.recapTail).toBe("# Story Recap\n\n## Chapter 1\nSara finds the letter.")
	})

	it("sets recapTail to null when no recap exists", () => {
		const chaptersDir = join(sandbox, "chapters")
		mkdirSync(chaptersDir, { recursive: true })
		const chapterPath = join(chaptersDir, "0001.md")
		writeFileSync(chapterPath, "---\nchapter: 1\nstatus: planned\n---\n\nProse.\n", "utf8")
		const ctx = composeSceneContext({ chapterPath, cwd: sandbox, novelRepo: sandbox })
		expect(ctx.recapTail).toBeNull()
	})
})
