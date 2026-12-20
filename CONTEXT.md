# CONTEXT.md — pi-novel-scribe glossary

> **Canonical domain language** for the pi-novel-scribe project. Terms here are
> the contract between architecture, code, and prose. New terms land here as
> they resolve. Implementation detail does not belong here — only language that
> domain experts (the author + future agents) need to agree on.

## Core separation

### **Novel repo** — the durable artifact

A standalone git repository that owns everything **about one novel**:
chapters, characters, world, story plans, foreshadowing, canon state. One
install of pi-novel-scribe can serve N novel repos; each novel repo is
independent and author-owned. The extension never writes into the novel repo
_through_ itself; it reads/writes via filesystem paths declared by the repo.

> **Decision:** Separate novel repo, configured path. The extension is a
> tool; the novel repo is a peer project. (Locked 2026-09-13, Q1.)

## Actors

### **Author**

The human running pi. Final authority on canon (hard design rule #1). Pi is
the runtime; the extension provides novel-specific orchestration. The author
is not a passive consumer — they make the consequential calls.

## Boundaries

### **Extension repo** (this repo: `pi-novel-scribe`)

TypeScript pi extension. Owns the agents, skills, tools, workflows. **No
novel prose lives here.** Stateless across novels.

### **Novel repo** (declarative path)

Sibling/cousin git repo declared via `.pi/settings.json` `novelRepo` key, or
a marker file (`novel-state.yaml`) the extension discovers upward from cwd.
The novel repo is the source of truth for canon, manuscript, and durable
state.

## Canon model

### **Canon**

The set of facts a reader can treat as true **if and only if** they have
read up to a given chapter. Authoritative canon is **derived from approved
prose**, never authored independently.

### **Approved prose**

Prose with `status: approved` in its chapter frontmatter. **Append-only**
from approval onward: prose edits require a new chapter version (the
extension refuses to overwrite approved prose in place). This is what makes
"canon = derivation of prose" cheap — the input never mutates.

### **Authored state** (outside prose)

Things the author commits to **before** they appear in prose: planned
chapters, scene scaffolds, character profiles (psychology, not state),
pre-written facts (`<!-- planned -->`), intentional foreshadowing
commitments. These are _author intent_, not canon — they become canon only
when the relevant prose is approved.

> **Decision:** Prose-as-source, canon-as-derived. Authored state lives
> only where prose is awkward to query (planning, intentional commitments,
> pre-written facts). (Locked 2026-09-13, Q2.)

### **Knowledge model** — how to represent "Sara knows X"

Three layers, in increasing order of explicitness:

1. **Reader knowledge** — pure derivation. "Reader knows F at chapter N" =
   any approved chapter ≤ N that mentions F (or has POV access to whoever
   mentions it). No store.
2. **Character knowledge** — POV-derived by default; overrides via authored
   file. A fact is known by character C if prose in a scene where C POVs
   states it (or C narrates it to someone). When prose disagrees with
   author intent (unreliable narrator, mystery), the authored belief file
   is the override.
3. **World truth** — authored commitment only. "What is actually true in
   this fiction, regardless of who knows it." Required for mysteries and
   unreliable narration. Lives in `state/world-truth.yaml`.

Beliefs file (`state/character-beliefs.yaml`) shape (proposed):

```yaml
characters:
  sara:
    believes:
      - "john betrayed the team"
      - "the lighthouse was abandoned in 1987"
  john:
    believes:
      - "he did not betray the team"
```

> **Decision:** POV-derived knowledge + authored overrides. (Locked
> 2026-09-13, Q3.)

## Story structure

### **Story Line** — a named, tracked narrative thread

A novel has **N story lines**, each named (`sara-investigation`,
`the-watcher`). Each line carries a `kind` (`bright | dark | subplot |
red-herring`) and an independent state machine: `objective / state /
next_target / hidden_information / planned_reveal`. The critic walks the
_active_ set on each chapter review; bright and dark are attributes, not
separate entity types.

> **Decision:** Named N-lines, `kind: bright | dark | subplot |
> red-herring` per line. (Locked 2026-09-13, Q4.)

> **Decision:** Inline scene markers, markdown-safe syntax (not HTML
> comments — survives most editors). (Locked 2026-09-13, Q5.)

### **Character profile** — the authored, prose-independent self

A character has two distinct files:

1. `characters/sara/profile.yaml` — hand-authored, **stable**. Identity
   (name, ID, pronouns, role), voice (register, sample lines, vocabulary),
   psychology (goals, fears, blind spots, dominant emotion), relevant
   backstory.
2. `state/character-beliefs.yaml` — auto-derived from POV + prose, with
   author overrides (Q3). Frequently updated by continuity runs.

The Writer reads both at scene-draft time but writes only the first; the
extension writes only the second.

> **Decision:** Two-file read (profile + beliefs), single-file write for
> each. (Locked 2026-09-13, Q6.)

### **Scene context packet** — the composable prompt for scene-level agents

When Writer, Critic, or Continuity operates on a specific scene, the
extension deterministically assembles a `scene-context.yaml` packet
containing: chapter plan, scene plan, POV character profile, POV character
beliefs (filtered to ≤ current chapter), story lines advanced by this scene,
and the last paragraph of prior prose for register continuity. The packet
is a pure function of `(novelRepo, sceneId)` and uses the cached
provenance per agent run — no LLM-judgment in composition, no `git`-style
Drift. Skills are loaded per-agent into the packet wrapper.

> **Decision:** Deterministic composition by the extension, not by an
> LLM. (Locked 2026-09-13, Q7.)

### **Approval gate** — level-2/level-3 pauses

Level-2 (ask) and Level-3 (explicit approval) gates pause the workflow and
open the relevant authored artifact in `$VISUAL` / `$EDITOR`. On editor
exit:

- **Save & quit** → edited artifact becomes the new state; workflow
  proceeds.
- **No-change (no diff)** → original proposal is approved as-stated.
- **Quit without save** → rollback to pre-proposal state; workflow aborts
  gracefully, surfaces the rollback reason.

A session-log entry records every gate decision (file path, before/after
state hash, user text note if any) so a later `/resume` can replay the
context. Level-1 (notify) gates emit only the session log; level-0
(automatic) emits nothing.

> **Decision:** Level-2/3 opens the artifact in user's editor;
> editor-save semantics drive the approval outcome. (Locked 2026-09-13,
> Q8.)

### **Workflow state** — chapter frontmatter, not session.jsonl

Each chapter carries a `status` field in its frontmatter, value from the
§18 enum (`planned | writing | drafted | human_editing | edited |
continuity_check | reviewing | revision_required | approved | canonized`).
On `session_start`, the extension scans chapters for non-terminal
statuses and offers to resume (`"Resume chapter 0005 in editor? [Y/n]"`).

Transition history lives in **git diff of chapter frontmatter** +
session-log audit entries. Two stores, neither is the workflow store
itself.

> **Decision:** Chapter frontmatter is the canonical workflow state.
> Session.jsonl holds only the chat-level replay. (Locked 2026-09-13,
> Q9.)

## Implementation strategy

### **Substrate-first MVP** — extension + editor + status, no LLM

The first vertical shipped under pi-novel-scribe is **substrate-only**:
the extension loads via `pi -e ./extensions/index.ts`, registers
`/novel write`, opens the next chapter file in `$EDITOR`, and updates the
chapter `status` frontmatter based on save/quit semantics. No LLM calls
yet — the substrate (novel-repo separation, editor roundtrip, status
machine, chapter frontmatter parsing) is what fails first if it fails,
and agents layered on top of broken substrate amplify the failure.

Agent prompts (Director, Planner, Writer, Critic, Continuity) are drafted
as plain Markdown alongside the substrate code from day 1 — they can be
read and iterated independently of the TypeScript agent code that
eventually loads them.

> **Decision:** Substrate-first MVP. Ship the chain, not the agents.
> (Locked 2026-09-13, Q10.)

### **Subagent** — earned, not declared

A subagent is a narrower LLM call invoked by a parent agent. We do not
pre-declare the §5 subagent list as shipped modules. The Critic, for
example, ships as **one LLM call** whose prompt asks for issues
segmented by `category: story | character | pacing | prose`. Real
subagents (e.g., a stand-alone Story Critic) are added only when
review-quality metrics show that segmentation-by-prompt is provably the
bottleneck.

> **Decision:** Subagents are earned by measured need, not declared up
> front. (Locked 2026-09-13, Q11.)

### **Scene schema** — authored intent vs derived facts

Each scene has two field classes:

1. **Plan-time (authored)** — emitted by Planner / set by author in
   the `@scene` marker: `id, pov, location, time, participants,
   purpose, conflict, turn, advances_lines`.
2. **Post-draft (derived)** — extracted by the extension after
   drafting: `information_revealed, foreshadowing_planted,
   emotional_state (before/after), word_count, tone`.

The Planner LLM only emits authored fields; the extension extracts the
rest. Single source of truth per field. Continuity / Critic consume the
derived fields in the scene-context packet.

> **Decision:** Authored vs derived split. Planner intents, extension
> derives. (Locked 2026-09-13, Q12.)

### **Workflow** — prompt-driven orchestration with route.yaml

Workflows (`/novel plan|write|review|revise|continue`) are defined as
slash commands backed by the Director. The Director's primary
mechanism is `config/route.yaml` (Q16): match input to a route, then
dispatch to the route's primary + support agents. For ambiguous input,
the Director falls back to LLM-determined orchestration.

> **Decision:** Routing-table workflows with LLM fallback. The
> Director is a router, not a free-form orchestrator. (Locked 2026-09-13,
> Q13 + Q16.)

### **Recursion safety** — hybrid (prompt + runtime guards)

The Director's prompt carries explicit caps (`max_agent_depth`,
`max_subagents_per_task`, `max_iterations`, `max_tokens`, `max_time`).
**In addition**, the extension tracks active depth via
`ctx.sessionManager` (per-agent counter as a session entry) and refuses
tool calls that would exceed caps. Tool calls return `isError: true`
with a "max_agent_depth exceeded" message. Caps are config-driven
(`config/novel-scribe.json` or `.pi/settings.json`).

> **Decision:** Hybrid: prompt-instructed + runtime-enforced caps.
> (Locked 2026-09-13, Q14.)

### **Skills** — multi-file SKILL.md, on-demand loading

A skill is a directory under `skills/<name>/` with:

- `SKILL.md` — pi frontmatter (`name`, `description`) + body. Body
  follows the review §6 fixed sections: Purpose / When to use / Inputs /
  Procedure / Constraints / Output / Failure conditions / Examples.
- `scripts/` (optional) — companion code the LLM can call (e.g., a
  pacing-analyzer's measurement script).
- `references/` (optional) — auxiliary docs the LLM reads on demand.

Skills ship with the extension. Only the description (`description`
field) is in the system prompt; the body is loaded via `/skill:name` on
demand. Skills version with the extension repo (git).

> **Decision:** Multi-file SKILL.md + on-demand loading per pi
> convention. (Locked 2026-09-13, Q15.)

### **Director** — routing-table orchestrator with LLM fallback

The Director is **not** a free-form orchestrator. It owns a
`config/route.yaml` (modeled on `~/.agents/route.yaml`) that lists
novel-specific intents, each with:

- `intent` (e.g., `write_chapter`, `plan_chapter`, `review_chapter`,
  `revise_chapter`, `continue_novel`, `inspect_novel_state`,
  `investigate_continuity`).
- `triggers` (keywords + phrases + optional regex).
- `primary` (workflow or agent).
- `support` (parallel agents; optional).
- `priority` (tie-break).
- `recursion_caps` (per-route overrides for Q14 limits).

The Director LLM's first job is route matching: try the table first.
If a route confidently matches, dispatch to its primary + support
agents. If none match, fall back to LLM-determined dispatch (Q13's
"prompt-driven" behavior). If still ambiguous, ask one clarifying
question — no ping-pong.

`config/route.yaml` ships with the extension (default intents for
novel-writing) and is overridable per-novel via `.pi/novel-state.yaml`.

> **Decision:** Routing-table orchestrator with LLM fallback,
> following the `~/.agents/route.yaml` pattern. (Locked 2026-09-13,
> Q16 — refines Q13.)

---

## Upstream authoring (v0.5)

### **Upstream stage**

One of the four authoring stages that run before the chapter pipeline: `/novel bible`, `/novel outline`, `/novel beats`, `/novel choices`. Each stage reads `story/premise.md`, receives deterministic corpus candidates, must record `template_refs` (Q44), and writes drafts through the editor gate. Its artifacts are authored state, never canon.

_Avoid_: chapter pipeline, planner step

**Relationships:** An upstream stage precedes the Planner. `/novel bible` must finalize before `/novel outline`, `/novel outline` before `/novel beats`; `/novel choices` requires only the premise. When `story/beats/` exists, the Planner gate requires finalized beat sheets.

**Example dialogue:**

- Author: "Draft the chapter."
- Agent: "The beat sheet for chapter 1 is missing. Run `/novel beats` first."

**Flagged ambiguities:** "Stage" also names workflow status values (planned, drafted, and so on). Upstream stage always means one of the four authoring commands.

> **Decision:** Four upstream stages run in pi-novel-scribe before the chapter pipeline. (Locked 2026-12-20, ADR-0014 Q39.)

### **Story bible**

The upstream setting corpus produced by `/novel bible`: `world/world.md` (physical world), `world/politics.md` (political order), and `characters/<id>/profile.yaml` plus `characters/<id>/arc.yaml`. Each artifact carries `template_refs` and passes the editor gate. The bible is authored state; facts enter canon only through approved prose.

_Avoid_: canon, world-truth

**Relationships:** The bible is the prerequisite for `/novel outline`. Character profiles feed the Planner and Writer; the plot gate reads `world/*.md` and character ids as the `bibleSummary`.

**Example dialogue:**

- Author: "Set up the world and characters."
- Agent: "`/novel bible` will draft world, politics, and characters; each draft opens in your editor for approval."

**Flagged ambiguities:** `state/world-truth.yaml` is not part of the bible. It holds violation-checkable facts derived from the finalized world and politics files.

> **Decision:** Story bible artifacts are authored state gated by the editor; facts enter canon only through approved prose. (Locked 2026-12-20, ADR-0014 Q42.)

### **Template ref**

A citation record shaped `{table, id, how_used}` (Q22, Q44) naming a corpus row and how an artifact uses it. Markdown artifacts store it in YAML frontmatter under `template_refs`; YAML artifacts store it at the top level. Every cited `(table, id)` must come from the stage's retrieved candidates.

_Avoid_: citation, source note

**Relationships:** Upstream stages validate `template_refs` before writing a draft. The Planner and Writer enforce the same shape on chapter plans (Q22).

**Example dialogue:**

- Author: "Why does the beat sheet cite this scene template?"
- Agent: "Its `template_refs` entry names the `scene_templates` row and the beat it shaped."

**Flagged ambiguities:** A `template_ref` documents provenance; it is not a command to copy the template.

> **Decision:** Every upstream artifact records `template_refs` drawn from its retrieved candidates. (Locked 2026-12-20, ADR-0014 Q44.)

### **Beat sheet**

The per-chapter upstream artifact at `story/beats/chapter-NNNN.md`: chapter goal, conflict, cast, linked story lines, ordered beats, and foreshadowing plant/payoff entries. Its beat skeleton comes from the selected `story_lines` structure and its scene skeleton from `scene_templates` candidates.

_Avoid_: chapter plan

**Relationships:** `/novel beats` requires a finalized `story/outline.md`. Once `story/beats/` exists, the Planner gate requires the chapter's beat sheet before `delegate_to_planner` runs; batch planning also requires `story/outline.md`.

**Example dialogue:**

- Author: "Plan chapters 1 through 3."
- Agent: "Planning is blocked until beat sheets for chapters 1, 2, and 3 are finalized."

**Flagged ambiguities:** A beat sheet is upstream authored intent. A chapter plan is the Planner's per-scene decomposition written into chapter frontmatter.

> **Decision:** When `story/beats/` exists, the Planner gate requires a finalized beat sheet per target chapter; batch planning also requires a finalized outline. (Locked 2026-12-20, ADR-0014 Q41.)

### **Choice set**

The trope and plot-structure decisions at `story/choices/tropes.yaml` and `story/choices/plot.yaml`. Each item records `chosen`, `alternatives`, `rationale`, and `template_ref`, with 2 to 3 concrete schemes carrying why-fits and risks. The draft starts at `status: refining`; the author keeps one scheme and saves to promote it.

_Avoid_: option list

**Relationships:** Tropes draw candidates from `writing_patterns` (filtered by genre and tags; English books skip this source and allow an empty artifact). Plot choices draw candidates from `story_lines`. The choice set is authored state.

**Example dialogue:**

- Author: "Pick the main trope."
- Agent: "Three concrete schemes are drafted; keep one in `chosen`, delete the rest, and save the file."

**Flagged ambiguities:** "Plot choice" names a `story/choices/plot.yaml` item, not a Planner chapter plan.

> **Decision:** Choice artifacts start at `status: refining` and are edited and saved through the same editor gate as other upstream drafts. (Locked 2026-12-20, ADR-0014 Q41.)

### **Rolling recap**

The human-editable running summary at `story/recap.md`. After each chapter draft, the Writer appends one entry of at most 200 characters; the last 800 characters are fed into the next chapter's Writer context so long novels carry summaries instead of full prose.

_Avoid_: summary file, canon recap

**Relationships:** The Writer appends entries after merging prose into the chapter; no editor gate is attached. The recap is authored state and may go stale.

**Example dialogue:**

- Author: "Fix the recap entry for chapter 2."
- Agent: "Edit `story/recap.md` directly; the next chapter draft will read the tail."

**Flagged ambiguities:** Recap entries never override canon or world truth.

> **Decision:** Rolling recap is authored state, appended by the Writer without an approval gate. (Locked 2026-12-20, ADR-0014 Q45.)

### **World truth**

The authored fact file `state/world-truth.yaml` with a top-level `truths` list of short, violation-checkable statements. `/novel bible` builds `state/world-truth.yaml.draft` from the frontmatter `truths` of finalized `world/world.md` and `world/politics.md`; saving the draft promotes it.

_Avoid_: world bible

**Relationships:** Continuity reads world truth as the authority for consistency checks. `world/*.md` carry atmosphere and description; world truth keeps only facts that prose can violate.

**Example dialogue:**

- Author: "Can a character fly here?"
- Agent: "Not unless `state/world-truth.yaml` lists flight as a world truth."

**Flagged ambiguities:** Atmosphere and sensory detail belong in `world/*.md`, not in world truth.

> **Decision:** World truth is the single authority for violation-checkable world facts; `world/*.md` supply narrative description. (Locked 2026-12-20, ADR-0014 Q41.)

---

<!-- open terms, not yet resolved, go below -->

