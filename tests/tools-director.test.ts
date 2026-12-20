/**
 * Tests for the `run_director` pi-tool wrapper.
 * The Director reads config/route.yaml at registration time, so we
 * point it at the project's real `config/route.yaml`.
 */

import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { registerDirectorTool } from "../extensions/orchestrator/director.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

const ROUTE_PATH = resolve(process.cwd(), "config/route.yaml")

describe("run_director tool wrapper", () => {
	it("registers under name `run_director`", () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		expect(pi.has("run_director")).toBe(true)
	})

	it("returns a dispatch plan for a matching input", async () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		const tool = pi.get("run_director")
		const result = (await tool.execute(
			"call-1",
			{ input: "write the next chapter" },
			undefined,
			undefined,
			makeFakeCtx(),
		)) as {
			content: Array<{ text: string }>
			details: {
				intent: string
				primary: string
				support: readonly string[]
				matched_via: string
			}
		}

		expect(result.details.intent).toBe("write_chapter")
		expect(result.details.primary).toBe("writer")
		expect(result.details.support).toContain("wiki_search")
		expect(result.details.support).toContain("planner")
		expect(["phrase", "keyword"]).toContain(result.details.matched_via)
		expect(result.content[0]?.text).toContain("Primary agent: writer")
	})

	it("plan_chapter dispatch plan surfaces wiki_search in support", async () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		const tool = pi.get("run_director")
		const result = (await tool.execute(
			"call-1",
			{ input: "plan chapter 3" },
			undefined,
			undefined,
			makeFakeCtx(),
		)) as {
			details: { intent: string; support: readonly string[] }
		}

		expect(result.details.intent).toBe("plan_chapter")
		expect(result.details.support).toContain("wiki_search")
	})

	it("review_chapter dispatch plan surfaces wiki_search in support", async () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		const tool = pi.get("run_director")
		const result = (await tool.execute(
			"call-1",
			{ input: "review the latest chapter" },
			undefined,
			undefined,
			makeFakeCtx(),
		)) as { details: { intent: string; support: readonly string[] } }

		expect(result.details.intent).toBe("review_chapter")
		expect(result.details.support).toContain("wiki_search")
	})

	it("throws when no route matches and LLM fallback is not wired", async () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		const tool = pi.get("run_director")
		await expect(
			tool.execute(
				"call-1",
				{ input: "asdf totally unrelated xyzzy" },
				undefined,
				undefined,
				makeFakeCtx(),
			),
		).rejects.toThrow(/no route matched/i)
	})
})

describe("run_director — language & support rendering", () => {
	it("answers in Chinese when language=zh", async () => {
		const pi = makeFakePi()
		registerDirectorTool(pi, ROUTE_PATH)
		const tool = pi.get("run_director")
		const result = (await tool.execute(
			"call-1",
			{ input: "write the next chapter", language: "zh" },
			undefined,
			undefined,
			makeFakeCtx(),
		)) as { content: Array<{ text: string }>; details: { language: string } }

		expect(result.details.language).toBe("zh")
		expect(result.content[0]?.text).toContain("调度器匹配")
		expect(result.content[0]?.text).toContain("主代理：writer")
	})

	it("renders an empty support list as none / 无", async () => {
		const { mkdtempSync, writeFileSync } = await import("node:fs")
		const { tmpdir } = await import("node:os")
		const { join } = await import("node:path")
		const dir = mkdtempSync(join(tmpdir(), "director-route-"))
		try {
			const routePath = join(dir, "route.yaml")
			writeFileSync(
				routePath,
				[
					"version: 1",
					"routes:",
					"  - intent: write_chapter",
					'    description: "Write a chapter"',
					"    triggers:",
					"      phrases:",
					"        - write the next chapter",
					"    agents:",
					"      primary: writer",
					"      support: []",
					"    priority: 100",
				].join("\n"),
				"utf8",
			)
			const pi = makeFakePi()
			registerDirectorTool(pi, routePath)
			const tool = pi.get("run_director")

			const en = (await tool.execute(
				"call-1",
				{ input: "write the next chapter" },
				undefined,
				undefined,
				makeFakeCtx(),
			)) as { content: Array<{ text: string }> }
			expect(en.content[0]?.text).toContain("Support: [none]")

			const zh = (await tool.execute(
				"call-1",
				{ input: "write the next chapter", language: "zh" },
				undefined,
				undefined,
				makeFakeCtx(),
			)) as { content: Array<{ text: string }> }
			expect(zh.content[0]?.text).toContain("支持：[无]")
		} finally {
			const { rmSync } = await import("node:fs")
			rmSync(dir, { recursive: true, force: true })
		}
	})
})

/**
 * Regression: the extension is installed as a global pi package, so pi
 * loads it in EVERY directory. Registration must never throw — a throw
 * here kills the whole pi process ("Pi couldn't start").
 */
describe("run_director — registration must never break pi startup", () => {
	it("registers without throwing when pi starts outside a novel repo", async () => {
		const { mkdtempSync, rmSync } = await import("node:fs")
		const { tmpdir } = await import("node:os")
		const { join } = await import("node:path")
		const dir = mkdtempSync(join(tmpdir(), "director-no-route-"))
		const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir)
		try {
			const pi = makeFakePi()
			expect(() => registerDirectorTool(pi, "config/route.yaml")).not.toThrow()
			expect(pi.has("run_director")).toBe(true)
		} finally {
			cwdSpy.mockRestore()
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it("reports the missing route table when the tool runs, not at startup", async () => {
		const { mkdtempSync, rmSync } = await import("node:fs")
		const { tmpdir } = await import("node:os")
		const { join } = await import("node:path")
		const dir = mkdtempSync(join(tmpdir(), "director-no-route-"))
		try {
			const pi = makeFakePi()
			registerDirectorTool(pi, "config/route.yaml")
			const tool = pi.get("run_director")
			await expect(
				tool.execute(
					"call-1",
					{ input: "write the next chapter" },
					undefined,
					undefined,
					makeFakeCtx({ cwd: dir }),
				),
			).rejects.toThrow(/route file not found/i)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it("loads the route table from the session cwd, not the process cwd", async () => {
		const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs")
		const { tmpdir } = await import("node:os")
		const { join } = await import("node:path")
		const dir = mkdtempSync(join(tmpdir(), "director-session-cwd-"))
		try {
			mkdirSync(join(dir, "config"))
			writeFileSync(
				join(dir, "config", "route.yaml"),
				[
					"version: 1",
					"routes:",
					"  - intent: session_cwd_only",
					'    description: "Route table that only exists in the session cwd"',
					"    triggers:",
					"      phrases:",
					"        - write the next chapter",
					"    agents:",
					"      primary: writer",
					"      support: []",
					"    priority: 100",
				].join("\n"),
				"utf8",
			)
			const pi = makeFakePi()
			registerDirectorTool(pi, "config/route.yaml")
			const tool = pi.get("run_director")
			const result = (await tool.execute(
				"call-1",
				{ input: "write the next chapter" },
				undefined,
				undefined,
				makeFakeCtx({ cwd: dir }),
			)) as { details: { intent: string } }
			expect(result.details.intent).toBe("session_cwd_only")
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
