import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerWriterAgent } from "../extensions/agents/writer.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `writer-recap-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	const piDir = join(tmpDir, ".pi")
	mkdirSync(piDir, { recursive: true })
	writeFileSync(
		join(piDir, "settings.json"),
		JSON.stringify({ wikiDbPath: join(tmpDir, "no-wiki.db") }),
		"utf8",
	)
})

afterEach(() => {
	rmSync(tmpDir, { recursive: true, force: true })
	vi.restoreAllMocks()
})

function writeChapter(path: string, chapterNumber: number): void {
	writeFileSync(
		path,
		`---\nchapter: ${chapterNumber}\nstatus: planned\n---\n\n@scene id=opening pov=sara\nold body\n`,
		"utf8",
	)
}

function packetFromMessages(messages: Array<{ content: string }>): Record<string, unknown> {
	const userMessage = messages[0]?.content ?? ""
	const match = /```\n([\s\S]*?)\n```/.exec(userMessage)
	if (!match?.[1]) throw new Error("no packet JSON found in user message")
	return JSON.parse(match[1]) as Record<string, unknown>
}

describe("delegate_to_writer rolling recap", () => {
	it("appends a recap entry after drafting and sends recapTail in the packet", async () => {
		const pi = makeFakePi()
		registerWriterAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeChapter(chapterPath, 1)

		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: "@scene id=opening pov=sara\n\nSara walked the dark corridor. The floorboards creaked.",
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_writer")
		const result = (await tool.execute(
			"c",
			{ chapter_id: chapterPath },
			undefined,
			undefined,
			ctx,
		)) as { details: { recapPath?: string | null } }

		expect(complete).toHaveBeenCalledTimes(1)
		const firstCall = complete.mock.calls[0]
		if (!firstCall) throw new Error("complete was not called")
		const firstPacket = packetFromMessages(firstCall[1].messages)
		expect(firstPacket.recapTail).toBeNull()

		expect(result.details.recapPath).toBe(join(tmpDir, "story", "recap.md"))
		const recap = readFileSync(join(tmpDir, "story", "recap.md"), "utf8")
		expect(recap).toContain("# Story Recap")
		expect(recap).toContain("## Chapter 1")
		expect(recap).not.toContain("@scene")
		const entry = recap.split("## Chapter 1\n")[1]?.trim() ?? ""
		expect(entry.length).toBeGreaterThan(0)
		expect(entry.length).toBeLessThanOrEqual(200)
		expect(entry).toContain("Sara walked the dark corridor.")
	})

	it("includes the previous recap entry in recapTail on the next chapter", async () => {
		const pi = makeFakePi()
		registerWriterAgent(pi)
		const firstPath = join(tmpDir, "0001.md")
		const secondPath = join(tmpDir, "0002.md")
		writeChapter(firstPath, 1)
		writeChapter(secondPath, 2)

		const firstComplete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: "@scene id=opening pov=sara\n\nSara found the hidden letter in the lighthouse.",
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete: firstComplete },
		})
		const tool = pi.get("delegate_to_writer")
		await tool.execute("c", { chapter_id: firstPath }, undefined, undefined, ctx)

		const secondComplete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: "@scene id=next pov=john\n\nJohn read the letter and understood everything.",
				},
			],
		})
		const secondCtx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete: secondComplete },
		})
		await tool.execute("c", { chapter_id: secondPath }, undefined, undefined, secondCtx)

		expect(secondComplete).toHaveBeenCalledTimes(1)
		const secondCall = secondComplete.mock.calls[0]
		if (!secondCall) throw new Error("complete was not called")
		const secondMessages = secondCall[1].messages
		const secondPacket = packetFromMessages(secondMessages)
		expect(typeof secondPacket.recapTail).toBe("string")
		expect(secondPacket.recapTail as string).toContain("## Chapter 1")
		expect(secondPacket.recapTail as string).toContain(
			"Sara found the hidden letter in the lighthouse.",
		)
		// The user message itself carries the packet (previously it was only the raw message).
		expect(secondMessages[0].content).toContain('"recapTail"')

		const recap = readFileSync(join(tmpDir, "story", "recap.md"), "utf8")
		expect(recap).toContain("## Chapter 1")
		expect(recap).toContain("## Chapter 2")
		expect(recap).toContain("John read the letter and understood everything.")
	})

	it("derives the recap chapter number from the filename when frontmatter omits chapter", async () => {
		const pi = makeFakePi()
		registerWriterAgent(pi)
		const chapterPath = join(tmpDir, "0007.md")
		writeFileSync(
			chapterPath,
			"---\nstatus: planned\n---\n\n@scene id=opening pov=sara\nold body\n",
			"utf8",
		)
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: "@scene id=opening pov=sara\n\nSara counted seven bells." }],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_writer")
		await tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx)
		const recap = readFileSync(join(tmpDir, "story", "recap.md"), "utf8")
		expect(recap).toContain("## Chapter 7\nSara counted seven bells.")
	})
})
