/**
 * English UI strings — tool descriptions, promptSnippet, promptGuidelines,
 * labels, status display names, and error message templates.
 *
 * Per ADR-0007: tool names stay English (`delegate_to_writer`); these are
 * the **author-facing** strings. Status keys in frontmatter stay English;
 * the display table is for tool output messages.
 */

import type { WorkflowStatus } from "../../workflow/status.ts"

export interface ToolStrings {
	readonly description: string
	readonly promptSnippet: string
	readonly promptGuidelines: readonly string[]
	readonly label: string
}

export const TOOL_STRINGS_EN: Readonly<Record<string, ToolStrings>> = {
	wiki_search: {
		label: "Wiki Search",
		description:
			"Search the reference corpus (story_lines, character_templates, scene_templates, writing_patterns, prompts) for templates thematically aligned with a query. Returns locally ranked FTS5 + embedding candidates and a top-N with rationale; pass rerank=true for an optional LLM rerank.",
		promptSnippet: "Look up matching reference templates from the LLM wiki.",
		promptGuidelines: [
			"Use wiki_search when a planner/critic needs thematically aligned reference templates for a chapter or character concept.",
			"Always set query to a single sentence describing the chapter plan, character concept, or scene intent.",
			"Top N defaults to 5; raise it (max 20) for broader coverage, lower it for tight top picks.",
			"Tables default to all 5; restrict to one table when you have a narrow question (e.g., only character_templates).",
			"Ranking is local by default (no LLM call); pass rerank=true only when thematic LLM reranking is worth the extra latency.",
		],
	},
	lookup_wst_prompt: {
		label: "Lookup WST Prompt",
		description:
			"Look up a prompt row in the wst prompts table by prompt_key, preferring the requested language (en/zh) and falling back to the other language. Returns the prompt content or a structured miss with the available keys.",
		promptSnippet: "Look up a wst prompt template by key with language fallback.",
		promptGuidelines: [
			"Use lookup_wst_prompt only for keys that already exist in the wst prompts table (snowflake keys, character.convert, scene.convert, pattern.improve, story_line.improve, QA).",
			"Always pass prompt_key to lookup_wst_prompt exactly as stored in wst (note existing spellings such as system.snowflake.expanded_sysnopsis).",
			"On lookup_wst_prompt found=false, do not retry blindly — continue with the local stage prompt and attach a warning.",
			"lookup_wst_prompt never throws; check the found flag in details instead of catching errors.",
		],
	},
	run_director: {
		label: "Run Director",
		description:
			"Route user input to a workflow via config/route.yaml. Returns the matched intent and primary agent. Phase 2 limitation: throws on no match (LLM fallback is Phase 3+).",
		promptSnippet: "Match user input against route table; returns intent + dispatch plan.",
		promptGuidelines: [
			"Use run_director when the user types /novel and you need to decide which workflow to invoke.",
			"After run_director, the LLM should call delegate_to_<intent> based on the returned intent name.",
			"The dispatch plan's `support` list mixes agent IDs and direct tool names. Bare names like `wiki_search` mean call that tool directly; anything else maps to `delegate_to_<name>`.",
			"Invoke support items in parallel with the primary agent. Read wiki_search picks BEFORE drafting so the chapter is grounded in reference templates.",
		],
	},
	delegate_to_writer: {
		label: "Writer",
		description:
			"Draft prose for a chapter. Reads scene context (Q7) deterministically, calls the LLM with the Writer prompt, writes prose into the chapter file, and transitions status → human_editing.",
		promptSnippet: "Generate chapter prose from the active scene context.",
		promptGuidelines: [
			"Use delegate_to_writer only when the chapter has an approved or provisional plan.",
			"Always set chapter_id (filename or absolute path) so the Writer knows what to draft.",
			"The scene context packet carries wikiReferences (corpus matches) per Q21 — draft with the cited templates' beats as the default rhythm.",
			"After drafting, the canonical workflow continues to Continuity validation (Phase 5+).",
		],
	},
	delegate_to_planner: {
		label: "Planner",
		description:
			"Generate a chapter plan. Reads novel state, calls the LLM, parses the YAML plan, writes it back to chapter frontmatter, transitions status → planned. With `chapters=N` (1–8), batches N successive plans in one LLM call (ADR-0009).",
		promptSnippet: "Generate a chapter plan from novel state (batch up to 8 via chapters param).",
		promptGuidelines: [
			"Use delegate_to_planner when the user asks to plan a chapter (route plan_chapter).",
			"Pass `chapters=N` (1–8) when the user requests a batch (e.g. /novel plan 5). N=1 is the default and preserves single-chapter behavior.",
			"Output ONLY a YAML plan block — single object for N=1 or `chapters: [{plan}, ...]` for N>1.",
			"Plans MUST cite corpus templates via template_refs (or an explicit exemption) — the packet's wikiReferences are the candidates (Q22 / ADR-0008).",
			"After the plan is written, the user reviews it; only then does /novel write invoke delegate_to_writer.",
		],
	},
	delegate_to_critic: {
		label: "Critic",
		description:
			"Review a chapter. Issues are segmented by `category` (story / character / pacing / prose / foreshadowing / continuity-issue / other) with severity (blocker / high / medium / low / praise) and an optional `pattern_ref` grounding the issue in a writing_patterns row. Output written to chapter frontmatter `review:` field.",
		promptSnippet: "Review a chapter and emit categorized issues.",
		promptGuidelines: [
			"Use delegate_to_critic when the user asks for review, critique, or feedback on a chapter (route review_chapter).",
			"Always set chapter_id so the Critic knows which chapter to read.",
			"The review packet carries wikiReferences (writing_patterns matches) — ground issues with pattern_ref when one applies (ADR-0008 §4).",
			"Output ONLY a YAML review block — no preamble, no commentary.",
		],
	},
	delegate_to_continuity: {
		label: "Continuity",
		description:
			"Canonical consistency queries. Read-only: inspect_novel_state (what does X know), investigate_continuity_break (find divergence), refresh (Phase 5+: writes back beliefs).",
		promptSnippet: "Read novel state, derive beliefs, find contradictions.",
		promptGuidelines: [
			"Use delegate_to_continuity for inspect_novel_state and investigate_continuity_break routes.",
			"Continuity is read-only in Phase 4. Mutation of canonical state goes through canon_propose (Phase 5).",
		],
	},
	delegate_to_bible: {
		label: "Story Bible",
		description:
			"Author the upstream story bible: world.md, politics.md, and characters/<id>/{profile,arc}.yaml. Each stage calls the LLM with corpus candidates, validates template_refs (Q44), and opens the editor gate for every draft. Also writes state/world-truth.yaml after world + politics finalize.",
		promptSnippet:
			"Author the story bible (world, politics, characters) through editor-gated drafts.",
		promptGuidelines: [
			"Use delegate_to_bible when the user asks to build the world, politics, or characters bible (route build_bible, or /novel bible).",
			"Pass stages=[world, politics, characters] (or a subset) to choose which bible stages delegate_to_bible runs; omit stages to run all three.",
			"delegate_to_bible writes .md.draft / .yaml.draft files and opens the editor gate — the author must approve each draft before it becomes final.",
			"If a draft is rolled back, delegate_to_bible stops the run and returns the stages processed so far; do not auto-retry the remaining stages.",
		],
	},
	delegate_to_outline: {
		label: "Outline",
		description:
			"Author the paragraph-level story outline and story lines from the selected wst story_lines structure. Requires a finalized bible and story/premise.md, loads system.snowflake_page at runtime, validates template_refs (Q44), and opens the editor gate for story/outline.md and story/story-lines.yaml.",
		promptSnippet: "Author the paragraph outline and story lines through editor-gated drafts.",
		promptGuidelines: [
			"Use delegate_to_outline when the user asks for a story outline or plot outline (route build_outline, or /novel outline).",
			"Pass structure=<story_lines id> to delegate_to_outline to choose a specific structure; omit it to take the first row in the working language.",
			"delegate_to_outline requires finalized world/world.md, world/politics.md, and characters/*/profile.yaml before any LLM call; run /novel bible first.",
			"delegate_to_outline writes story/outline.md.draft and story/story-lines.yaml.draft and opens the editor gate; if a draft rolls back, do not auto-retry.",
		],
	},
	delegate_to_beats: {
		label: "Beats",
		description:
			"Author chapter beat sheets (story/beats/chapter-NNNN.md) from the finalized outline, its story_lines structure, and scene_templates. Validates template_refs (Q44) and opens the editor gate per chapter.",
		promptSnippet: "Author chapter beat sheets through editor-gated drafts.",
		promptGuidelines: [
			"Use delegate_to_beats when the user asks for a chapter beat sheet or chapter beats (route build_beats, or /novel beats).",
			"Pass chapter=<N> to delegate_to_beats for one chapter or chapters=<N> (1-8) for chapters 1..N; omit both to write chapter 1.",
			"delegate_to_beats requires a finalized story/outline.md before any LLM call; run /novel outline first.",
			"delegate_to_beats writes story/beats/chapter-NNNN.md.draft and opens the editor gate; if a draft rolls back, it stops the run and does not auto-retry.",
		],
	},
	delegate_to_choices: {
		label: "Choices",
		description:
			"Author trope and plot-structure choices (story/choices/tropes.yaml + plot.yaml). Tropes come from writing_patterns and plot structures from story_lines; each choice carries 2-3 concrete schemes with why/risks, validates template_refs (Q44), and opens the editor gate for each YAML draft.",
		promptSnippet: "Author trope and plot choices through editor-gated drafts.",
		promptGuidelines: [
			"Use delegate_to_choices when the user asks to choose tropes or plot structure (route build_choices, or /novel choices).",
			"Pass stages=[tropes, plot] (or a subset) to delegate_to_choices to choose which choice stages run; omit stages to run both in order.",
			"Pass genre=[...] and tags=[...] to delegate_to_choices to filter writing_patterns candidates; English novels have no writing_patterns source and yield an empty tropes artifact.",
			"delegate_to_choices requires story/premise.md before any LLM call, writes story/choices/tropes.yaml.draft and plot.yaml.draft, and opens the editor gate; if a draft rolls back, it stops the run and does not auto-retry.",
		],
	},
	delegate_to_quality: {
		label: "Quality",
		description:
			"Score a chapter with the configured QC model, write state/quality/chapter-NNNN.yaml, enforce producer/QC model separation, and emit a step HTML result.",
		promptSnippet: "Run quality control scoring with a model distinct from the producer.",
		promptGuidelines: [
			"Use delegate_to_quality to score a chapter before approval; producer and QC models must resolve to different provider/models.",
			"Set chapter_id to the 4-digit chapter id (for example 0001).",
			"Quality reports are written to state/quality/ and mirrored in state/project-status.yaml.",
		],
	},
}

export const STATUS_DISPLAY_EN: Readonly<Record<WorkflowStatus, string>> = {
	planned: "Planned",
	writing: "Writing",
	drafted: "Drafted",
	human_editing: "Human Editing",
	edited: "Edited",
	continuity_check: "Continuity Check",
	reviewing: "Reviewing",
	revision_required: "Revision Required",
	approved: "Approved",
	canonized: "Canonized",
}

export const HELP_TEXT_EN = `Available subcommands:
  /novel write [chapter] [--lang=<en|zh>]  — open the chapter in your editor; mark drafted on save.
  /novel bible [--world|--politics|--characters] [--lang=<en|zh>]
                                           — author the story bible (world, politics, characters) through editor gates.
  /novel outline [--structure <id>] [--premise "..."] [--lang=<en|zh>]
                                           — author the paragraph outline + story lines through editor gates.
  /novel beats [--chapter N | --chapters N] [--lang=<en|zh>]
                                           — author chapter beat sheets through editor gates.
  /novel choices [--tropes|--plot] [--genre <g>] [--tags a,b] [--lang=<en|zh>]
                                           — author trope and plot-structure choices through editor gates.
  /novel approve <chapter>                 — approve a chapter after a passing QC report.
  /novel help                              — show this message.
  /novel <anything>                        — LLM tool loop (run_director → delegate_to_<primary>).

Built-in agent tools:
  delegate_to_writer       — drafts prose from scene context (Q7).
  delegate_to_planner      — plan-time intent.
  delegate_to_critic       — review intent.
  delegate_to_continuity   — canon consistency (Phase 4: read-side).
  delegate_to_bible        — author the story bible (world, politics, characters) via editor gates (ADR-0014).
  delegate_to_outline      — author the story outline + story lines via editor gates (ADR-0014).
  delegate_to_beats        — author chapter beat sheets via editor gates (ADR-0014).
  delegate_to_choices      — author trope and plot-structure choices via editor gates (ADR-0014).
  delegate_to_quality      — score a chapter with the QC model (ADR-0016).
  run_director             — route-table router (ADR-0004).
  canon_propose            — propose a Canon Change (Phase 5).
  canon_approve            — editor-as-gate for a Canon Change draft (Phase 6.6).
  wiki_search              — LLM wiki: pick top-N reference templates (Phase 8).
  lookup_wst_prompt        — look up a wst prompt row by key with language fallback (ADR-0014).
`

export const ERROR_MESSAGES_EN = {
	wiki_no_model:
		"wiki rerank requires an active model; run inside a pi session with a model bound.",
	wiki_db_missing: (path: string) =>
		`wiki DB not found at ${path}. Set "wikiDbPath" in .pi/settings.json or restore the default snapshot.`,
	editor_no_model: (agent: string) => `${agent}: no active model in this session.`,
	editor_chapter_approved: (agent: string, status: string) =>
		`${agent}: chapter is ${status} — refusing to overwrite approved canon.`,
	editor_no_prose: (agent: string) => `${agent}: LLM produced no prose.`,
	editor_no_yaml_plan: (agent: string) =>
		`${agent}: LLM output had no \`\`\`yaml fenced plan block.`,
	editor_no_yaml_review: (agent: string) =>
		`${agent}: LLM output had no \`\`\`yaml fenced review block.`,
	route_no_match: (input: string) =>
		`run_director: no route matched input "${input.slice(0, 60)}" and LLM fallback is not yet wired (Phase 3+). Add a fallback route to config/route.yaml or wire the LLM classifier.`,
	plan_missing_template_refs: (agent: string) =>
		`${agent}: plan cites no template_refs and carries no explicit exemption. Cite corpus templates (template_refs) or set template_refs_exempt: true with template_refs_exempt_rationale (Q22 / ADR-0008).`,
	plan_no_chapters_to_plan:
		"delegate_to_planner (batch): no writable chapters found in chapters/ — nothing to plan. Check the anchor and ensure at least one chapter is in non-terminal status.",
	plan_block_validation_failed:
		"delegate_to_planner (batch): one or more plan blocks failed validation (missing template_refs or malformed). Successful plans were written; failed chapters were left untouched. Re-run with a smaller `chapters` count to retry just the failed ones.",
	wiki_packet_degraded: (reason: string) =>
		`wiki references unavailable for this packet (writing proceeds without them): ${reason}`,
	wiki_rerank_budget:
		"wiki rerank budget exhausted for this packet assembly — falling back to BM25 order.",
	bible_missing_premise: (path: string) =>
		`No story premise found at ${path}. Create story/premise.md with a paragraph-long premise before running /novel bible.`,
	bible_no_corpus: (stage: string) =>
		`Bible corpus unavailable or no matching templates for stage "${stage}". Check "wikiDbPath" in .pi/settings.json or restore the wst snapshot.`,
	bible_invalid_output: (detail: string) =>
		`Bible stage produced invalid LLM output: ${detail}. Re-run /novel bible.`,
	bible_invalid_template_refs: (stage: string) =>
		`Bible stage "${stage}" must cite at least 1 valid template_refs entry from wikiReferences candidates (Q44).`,
	outline_missing_premise: (path: string) =>
		`No story premise found at ${path}. Create story/premise.md or pass --premise "..." before running /novel outline.`,
	outline_bible_not_finalized: (detail: string) =>
		`Story bible is not finalized: ${detail}. Run /novel bible and approve the gated drafts before /novel outline.`,
	outline_structure_not_found: (detail: string) =>
		`Outline structure unavailable: ${detail}. Check "wikiDbPath" in .pi/settings.json or pass a valid --structure id.`,
	outline_invalid_output: (detail: string) =>
		`Outline stage produced invalid LLM output: ${detail}. Re-run /novel outline.`,
	outline_invalid_template_refs: (stage: string) =>
		`Outline stage "${stage}" must cite at least 1 valid template_refs entry from wikiReferences candidates (Q44).`,
	beats_outline_not_finalized: (detail: string) =>
		`Story outline is not finalized: ${detail}. Run /novel outline and approve the gated drafts before /novel beats.`,
	beats_no_corpus: (detail: string) =>
		`Beats corpus unavailable: ${detail}. Check "wikiDbPath" in .pi/settings.json or restore the wst snapshot.`,
	beats_invalid_output: (detail: string) =>
		`Beats stage produced invalid LLM output: ${detail}. Re-run /novel beats.`,
	beats_invalid_template_refs: (stage: string) =>
		`Beats stage "${stage}" must cite at least 1 valid template_refs entry from wikiReferences candidates (Q44).`,
	choices_missing_premise: (path: string) =>
		`No story premise found at ${path}. Create story/premise.md before running /novel choices.`,
	choices_no_corpus: (stage: string) =>
		`Choices corpus unavailable for stage "${stage}". Check "wikiDbPath" in .pi/settings.json or restore the wst snapshot.`,
	choices_invalid_output: (detail: string) =>
		`Choices stage produced invalid LLM output: ${detail}. Re-run /novel choices.`,
	choices_invalid_template_refs: (stage: string) =>
		`Choices stage "${stage}" must cite valid template_refs entries from wikiReferences candidates (Q44).`,
	planner_upstream_gate: (detail: string) =>
		`Planner upstream gate blocked this plan: ${detail}. Finalize and approve the required beat sheets with /novel beats before planning.`,
} as const
