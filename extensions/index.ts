import { resolve } from "node:path"
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import { registerContinuityAgent } from "./agents/continuity.ts"
import { registerCriticAgent } from "./agents/critic.ts"
import { registerPlannerAgent } from "./agents/planner.ts"
import { registerWriterAgent } from "./agents/writer.ts"
import { handleNovelApprove, parseApproveArgs } from "./commands/novel-approve.ts"
import { handleNovelBeats, parseBeatsArgs } from "./commands/novel-beats.ts"
import { handleNovelBible, parseBibleArgs } from "./commands/novel-bible.ts"
import { handleNovelChoices, parseChoicesArgs } from "./commands/novel-choices.ts"
import { handleNovelOutline, parseOutlineArgs } from "./commands/novel-outline.ts"
import { handleNovelWrite } from "./commands/novel-write.ts"
import { openApprovalGate } from "./editor/gate.ts"
import { helpText, resolveLanguage } from "./i18n/index.ts"
import { listDraftCanonChanges, proposeCanonChange } from "./novel/canon.ts"
import { applyApprovalFromGate } from "./novel/canon-approval.ts"
import { registerDirectorTool } from "./orchestrator/director.ts"
import { loadRouteTable, matchRoute, type RouteTable } from "./orchestrator/route.ts"
import { resolveNovelRepo } from "./state/path-resolver.ts"
import { registerStatusWidget } from "./tmux/widget.ts"
import { registerBeatsTool } from "./tools/beats.ts"
import { registerBibleTool } from "./tools/bible.ts"
import { registerChoicesTool } from "./tools/choices.ts"
import { registerLookupWstPromptTool } from "./tools/lookup-wst-prompt.ts"
import { registerOutlineTool } from "./tools/outline.ts"
import { registerQualityTool } from "./tools/quality.ts"
import { registerWikiSearchTool } from "./tools/wiki-search.ts"

const ROUTE_PATH = "config/route.yaml"

export default function (pi: ExtensionAPI): void {
	registerDirectorTool(pi, ROUTE_PATH)
	registerPlannerAgent(pi)
	registerWriterAgent(pi)
	registerCriticAgent(pi)
	registerContinuityAgent(pi)
	registerCanonTools(pi)

	pi.registerCommand("novel", {
		description: "Novel writing commands",
		handler: async (args, ctx) => {
			const trimmed = args.trim()
			const subcommand = trimmed.split(/\s+/)[0] ?? ""
			const langFlag = parseLangFlag(trimmed)
			if (subcommand === "" || subcommand === "help") {
				ctx.ui.notify(helpText(langFlag ?? resolveLanguage(ctx, { cwd: ctx.cwd })), "info")
				return
			}
			if (await runExplicitNovelSubcommand(subcommand, trimmed, langFlag, ctx)) return
			if (trySendDirectorPrompt(pi, trimmed)) return
			let table: RouteTable
			try {
				table = loadRouteTable(resolve(ctx.cwd, ROUTE_PATH))
			} catch (err) {
				ctx.ui.notify(`Could not load route table: ${(err as Error).message}`, "error")
				return
			}
			const match = matchRoute(trimmed, table)
			if (!match) {
				ctx.ui.notify(
					`No route matched "${trimmed.slice(0, 60)}". LLM fallback not yet wired (Phase 3+).`,
					"warning",
				)
				return
			}
			ctx.ui.notify(
				`Director matched intent="${match.intent}" (${match.matched_via}: "${match.matched_trigger}") ` +
					`→ primary: ${match.route.agents.primary}, support: [${match.route.agents.support.join(", ") || "none"}].`,
				"info",
			)
		},
	})

	pi.on("session_start", async (_event, ctx) => {
		try {
			const t = loadRouteTable(resolve(ctx.cwd, ROUTE_PATH))
			ctx.ui.notify(`pi-novel-scribe loaded. ${t.routes.length} routes registered.`, "info")
		} catch {
			ctx.ui.notify("pi-novel-scribe loaded (no route table found yet).", "info")
		}
	})

	registerStatusWidget(pi)
	registerWikiSearchTool(pi)
	registerLookupWstPromptTool(pi)
	registerBibleTool(pi)
	registerOutlineTool(pi)
	registerBeatsTool(pi)
	registerChoicesTool(pi)
	registerQualityTool(pi)
}

function registerCanonTools(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "canon_propose",
		label: "Canon Propose",
		description:
			"Create a Canon Change proposal (.yaml.draft) under state/canon-changes/. Author approval happens via canon_approve (editor-as-gate, Q8).",
		promptSnippet:
			"Propose a structured Canon Change for the Continuity agent to validate and the author to approve.",
		promptGuidelines: [
			"Use canon_propose when the LLM (Writer) emits proposed_state_changes alongside prose.",
			"After canon_propose, the Change awaits Continuity validation + author approval (Phase 6+ workflow).",
		],
		parameters: Type.Object({
			id: Type.String({ description: "Stable change ID (e.g., F-023-ch5)." }),
			kind: Type.String({
				description:
					"One of: character_belief_added | character_belief_revised | world_fact_added | foreshadowing_planted | foreshadowing_revealed | thread_opened | thread_resolved | timeline_event",
			}),
			target: Type.String({
				description: "Subject of the change (character id, location id, etc.).",
			}),
			payload: Type.Record(Type.String(), Type.Unknown(), {
				description: "Structured change body.",
			}),
			rationale: Type.String({ description: "Why this change is canon." }),
			proposed_in_chapter: Type.Number({ description: "Chapter index where proposed." }),
			chapter_file: Type.String({ description: "Path of the source chapter file." }),
		}),
		async execute(_toolCallId, rawParams, _signal, _onUpdate, ctx) {
			const params = rawParams as {
				id: string
				kind: string
				target: string
				payload: Record<string, unknown>
				rationale: string
				proposed_in_chapter: number
				chapter_file: string
			}
			const novelRepo = resolveNovelRepo(ctx.cwd).path
			const draftPath = proposeCanonChange(novelRepo, {
				...params,
				kind: params.kind as Parameters<typeof proposeCanonChange>[1]["kind"],
			})
			return {
				content: [
					{
						type: "text",
						text: `Canon Change proposed: ${params.id} (kind=${params.kind}). Draft at: ${draftPath}.`,
					},
				],
				details: { draftPath, changeId: params.id },
			}
		},
	})

	pi.registerTool({
		name: "canon_approve",
		label: "Canon Approve",
		description:
			"Open a Canon Change .yaml.draft in the user's editor (Q8). Save = approve (apply canon). No-change = approve-as-stated. Quit-no-save = rollback (delete draft).",
		promptSnippet:
			"Open a Canon Change draft in $EDITOR so the author can approve, edit, or reject it.",
		promptGuidelines: [
			"Use canon_approve after canon_propose has created a draft and Continuity has validated it.",
			"Author save → promote .yaml.draft → .yaml (status: approved). No-save → delete .draft (rolled-back).",
		],
		parameters: Type.Object({
			change_id: Type.String({ description: "ID of the Canon Change to approve." }),
			approved_in_chapter: Type.Number({
				description: "Chapter where the approval is recorded.",
			}),
		}),
		async execute(_toolCallId, rawParams, _signal, _onUpdate, ctx) {
			const params = rawParams as { change_id: string; approved_in_chapter: number }
			const novelRepo = resolveNovelRepo(ctx.cwd).path
			if (!listDraftCanonChanges(novelRepo).some((draft) => draft.id === params.change_id)) {
				throw new Error(`No Canon Change draft for id=${params.change_id}`)
			}
			const draftPath = `${novelRepo}/state/canon-changes/${params.change_id}.yaml.draft`
			const gate = await openApprovalGate({ filePath: draftPath })
			const result = applyApprovalFromGate(draftPath, params.approved_in_chapter, gate)
			return {
				content: [
					{
						type: "text",
						text: `Canon ${params.change_id}: ${result.outcome}${result.approvedPath ? ` → ${result.approvedPath}` : ""}.`,
					},
				],
				details: result,
			}
		},
	})
}

async function runExplicitNovelSubcommand(
	subcommand: string,
	trimmed: string,
	langFlag: "en" | "zh" | undefined,
	ctx: ExtensionCommandContext,
): Promise<boolean> {
	const rest = trimmed.slice(subcommand.length).trim()
	switch (subcommand) {
		case "write":
			await handleNovelWrite(ctx, undefined, { language: langFlag })
			return true
		case "bible": {
			const args = parseBibleArgs(rest)
			await handleNovelBible(ctx, undefined, {
				stages: args.stages,
				language: args.language ?? langFlag,
			})
			return true
		}
		case "outline": {
			const args = parseOutlineArgs(rest)
			await handleNovelOutline(ctx, undefined, {
				structure: args.structure,
				premise: args.premise,
				language: args.language ?? langFlag,
			})
			return true
		}
		case "beats": {
			const args = parseBeatsArgs(rest)
			await handleNovelBeats(ctx, undefined, {
				chapter: args.chapter,
				chapters: args.chapters,
				language: args.language ?? langFlag,
			})
			return true
		}
		case "choices": {
			const args = parseChoicesArgs(rest)
			await handleNovelChoices(ctx, undefined, {
				stages: args.stages,
				genre: args.genre,
				tags: args.tags,
				language: args.language ?? langFlag,
			})
			return true
		}
		case "approve": {
			const args = parseApproveArgs(rest)
			await handleNovelApprove(ctx, {
				chapter: args.chapter,
				language: args.language ?? langFlag,
			})
			return true
		}
		default:
			return false
	}
}

function trySendDirectorPrompt(pi: ExtensionAPI, trimmed: string): boolean {
	try {
		pi.sendUserMessage(
			`The user invoked: /novel ${trimmed}\nUse the run_director tool with input="${trimmed}" to route this to the right workflow. Then invoke the matched agent's delegate_to_<primary> tool as needed.`,
		)
		return true
	} catch {
		return false
	}
}

function parseLangFlag(args: string): "en" | "zh" | undefined {
	const value = /--lang=([a-z]{2})/.exec(args)?.[1]
	return value === "en" || value === "zh" ? value : undefined
}
