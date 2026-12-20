/**
 * Tests for the `delegate_to_planner` pi-tool wrapper.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerPlannerAgent } from "../extensions/agents/planner.ts"
import { makeFakeCtx, makeFakePi } from "./_helpers/fakePi.ts"

let tmpDir = ""

beforeEach(() => {
	tmpDir = join(tmpdir(), `planner-tool-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mkdirSync(tmpDir, { recursive: true })
	// Deliberately missing wiki DB → packet wiki injection takes the ADR-0008 degradation path (offline, hermetic).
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

describe("delegate_to_planner tool wrapper", () => {
	it("registers under name `delegate_to_planner`", () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		expect(pi.has("delegate_to_planner")).toBe(true)
	})

	it("writes a plan and transitions status to planned", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")

		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: 'Here\'s the plan:\n```yaml\nid: opening\npov: sara\nbeats:\n  - setup\n  - escalation\ntemplate_refs:\n  - { table: scene_templates, id: "st-001", how_used: "opening beat skeleton" }\n```\nDone.',
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_planner")
		const result = (await tool.execute(
			"c",
			{ chapter_id: chapterPath },
			undefined,
			undefined,
			ctx,
		)) as { content: Array<{ text: string }>; details: { chapterPath: string; status: string } }

		expect(complete).toHaveBeenCalledTimes(1)
		const details = result.details as unknown as { chapterPath: string; plan: unknown }
		expect(details.chapterPath).toBe(chapterPath)
		expect(details.plan).toEqual({
			id: "opening",
			pov: "sara",
			beats: ["setup", "escalation"],
			template_refs: [
				{ table: "scene_templates", id: "st-001", how_used: "opening beat skeleton" },
			],
		})
		expect(result.content[0]?.text).toContain("Planned")

		const updated = readFileSync(chapterPath, "utf8")
		expect(updated).toContain("plan:")
		expect(updated).toMatch(/status:\s*"?planned"?/)
	})

	it("passes character arcs to the planner packet", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		const arcDir = join(tmpDir, "characters", "sara")
		mkdirSync(arcDir, { recursive: true })
		writeFileSync(join(arcDir, "arc.yaml"), "character_id: sara\nstage: trust\n", "utf8")
		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: '```yaml\nid: opening\npov: sara\ntemplate_refs:\n  - { table: scene_templates, id: "st-001", how_used: "x" }\n```',
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_planner")
		await tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx)
		const call = complete.mock.calls[0]?.[1] as {
			messages?: Array<{ content?: string }>
		}
		const user = call.messages?.[0]?.content ?? ""
		expect(user).toContain("characterArcs")
		expect(user).toContain("stage: trust")
	})

	it("rejects a plan that cites no template_refs and carries no exemption (Q22)", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0003.md")
		writeFileSync(chapterPath, `---\nchapter: 3\nstatus: planned\n---\n\nBody.`, "utf8")

		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: "```yaml\nid: opening\npov: sara\nbeats:\n  - setup\n```",
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/template_refs/i)
	})

	it("accepts a plan with an explicit exemption plus rationale", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0004.md")
		writeFileSync(chapterPath, `---\nchapter: 4\nstatus: planned\n---\n\nBody.`, "utf8")

		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: '```yaml\nid: opening\npov: sara\ntemplate_refs_exempt: true\ntemplate_refs_exempt_rationale: "corpus has no match for this dream-sequence chapter"\n```',
				},
			],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_planner")
		const result = (await tool.execute(
			"c",
			{ chapter_id: chapterPath },
			undefined,
			undefined,
			ctx,
		)) as { details: { plan: Record<string, unknown> } }
		expect(result.details.plan.template_refs_exempt).toBe(true)
	})

	it("throws when the LLM produces no yaml block", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0002.md")
		writeFileSync(chapterPath, `---\nchapter: 2\nstatus: planned\n---\n\nBody.`, "utf8")

		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: "I can't plan right now." }],
		})
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "test-model" },
			modelRegistry: { complete },
		})
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/yaml fenced plan block/i)
	})
})

describe("delegate_to_planner — error paths", () => {
	it("throws when no model is bound to the session", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute(
				"c",
				{ chapter_id: join(tmpDir, "0001.md") },
				undefined,
				undefined,
				makeFakeCtx({ cwd: tmpDir }),
			),
		).rejects.toThrow(/no active model/i)
	})

	it("throws when the LLM returns no YAML block", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		const complete = vi
			.fn()
			.mockResolvedValue({ content: [{ type: "text", text: "Sorry, no plan." }] })
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/no ```yaml fenced plan block/)
	})

	it("throws on malformed YAML inside the block", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: "```yaml\n\t- [unclosed\n```" }],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/YAML parse error/)
	})

	it("throws when the YAML block parses to a non-object", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		const complete = vi
			.fn()
			.mockResolvedValue({ content: [{ type: "text", text: "```yaml\n42\n```" }] })
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/not an object/)
	})

	it("throws when the plan cites no template_refs and has no exemption", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		const complete = vi.fn().mockResolvedValue({
			content: [{ type: "text", text: "```yaml\nobjective: no citations\n```" }],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx),
		).rejects.toThrow(/cites no template_refs/)

		await expect(
			tool.execute("c", { chapter_id: chapterPath, language: "zh" }, undefined, undefined, ctx),
		).rejects.toThrow(/语料库模板/)
	})
})

describe("delegate_to_planner — batch edges", () => {
	function writeChapters(): { first: string; second: string } {
		const dir = join(tmpDir, "chapters")
		mkdirSync(dir, { recursive: true })
		const first = join(dir, "0001.md")
		const second = join(dir, "0002.md")
		writeFileSync(first, `---\nchapter: 1\nstatus: planned\n---\n\nBody.`, "utf8")
		writeFileSync(second, `---\nchapter: 2\nstatus: planned\n---\n\nBody.`, "utf8")
		return { first, second }
	}

	it("persists valid blocks, reports failed blocks, and leaves failed files untouched", async () => {
		const { first, second } = writeChapters()
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: [
						"```yaml",
						"chapters:",
						"  - objective: ch1 plan",
						"    template_refs:",
						'      - { table: scene_templates, id: "st-1", how_used: "beats" }',
						"  - objective: ch2 plan without citations",
						"```",
					].join("\n"),
				},
			],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		const result = (await tool.execute(
			"c",
			{ chapter_id: first, chapters: 2 },
			undefined,
			undefined,
			ctx,
		)) as {
			content: Array<{ text: string }>
			details: { persisted: string[]; failed: unknown[]; warning?: string }
		}

		expect(result.details.persisted).toHaveLength(1)
		expect(result.details.failed).toHaveLength(1)
		expect(result.details.warning).toBeTruthy()
		expect(result.content[0]?.text).toContain("1 failed validation")

		const firstFile = readFileSync(first, "utf8")
		expect(firstFile).toContain("ch1 plan")
		// The failed chapter is untouched — no plan key written.
		const secondFile = readFileSync(second, "utf8")
		expect(secondFile).not.toContain("plan:")
	})

	it("accepts a single plan object as a batch response", async () => {
		const { first } = writeChapters()
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: '```yaml\nplan:\n  objective: solo\n  template_refs:\n    - { table: scene_templates, id: "st-1", how_used: "x" }\n```',
				},
			],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		const result = (await tool.execute(
			"c",
			{ chapter_id: first, chapters: 2 },
			undefined,
			undefined,
			ctx,
		)) as { details: { persisted: string[]; failed: unknown[] } }

		expect(result.details.persisted).toHaveLength(1)
		expect(result.details.failed).toHaveLength(0)
	})

	it("throws when no writable chapters exist", async () => {
		const dir = join(tmpDir, "chapters")
		mkdirSync(dir, { recursive: true })
		writeFileSync(join(dir, "0001.md"), `---\nchapter: 1\nstatus: approved\n---\n\nBody.`, "utf8")
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const ctx = makeFakeCtx({
			cwd: tmpDir,
			model: { id: "m" },
			modelRegistry: { complete: vi.fn() },
		})
		const tool = pi.get("delegate_to_planner")
		await expect(
			tool.execute(
				"c",
				{ chapter_id: join(dir, "0001.md"), chapters: 2 },
				undefined,
				undefined,
				ctx,
			),
		).rejects.toThrow(/no writable chapters/)
	})
})

describe("persistPlannerPlan — frontmatter rendering", () => {
	it("renders null frontmatter values as null and rebuilds from unparseable frontmatter", async () => {
		const pi = makeFakePi()
		registerPlannerAgent(pi)
		const chapterPath = join(tmpDir, "0001.md")
		writeFileSync(chapterPath, `---\nchapter: 1\nnote: ~\nstatus: planned\n---\n\nBody.`, "utf8")
		const complete = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: '```yaml\nobjective: fresh plan over broken fm\ntemplate_refs:\n  - { table: scene_templates, id: "st-1", how_used: "x" }\n```',
				},
			],
		})
		const ctx = makeFakeCtx({ cwd: tmpDir, model: { id: "m" }, modelRegistry: { complete } })
		const tool = pi.get("delegate_to_planner")
		await tool.execute("c", { chapter_id: chapterPath }, undefined, undefined, ctx)

		const updated = readFileSync(chapterPath, "utf8")
		expect(updated).toContain("note: null")
		expect(updated).toContain("fresh plan over broken fm")
	})
})
