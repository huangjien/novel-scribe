/**
 * P0 schemas for pi-novel-scribe: TypeScript interfaces plus lightweight
 * runtime validators. Authored YAML state is canonical (Q12).
 */

import type { WikiTable } from "../wiki/schema.ts"

export interface TemplateRef {
	readonly table: WikiTable
	readonly id: string
	readonly how_used: string
}
export interface Character {
	readonly id: string
	readonly name: string
	readonly aliases: readonly string[]
	readonly pronouns: string | null
	readonly role: "protagonist" | "antagonist" | "supporting" | "narrator" | "other"
}
export interface CharacterKnowledge {
	readonly character_id: string
	readonly believes: readonly string[]
	readonly authored_overrides: readonly string[]
	readonly derived_at_chapter: number | null
}
export type SceneKind = "plan" | "drafted" | "approved" | "canonized"
export interface Scene {
	readonly id: string
	readonly kind: SceneKind
	readonly chapter: number
	readonly pov: string
	readonly location: string | null
	readonly time: string | null
	readonly participants: readonly string[]
	readonly purpose: string | null
	readonly conflict: string | null
	readonly turn: string | null
	readonly advances_lines: readonly string[]
	readonly template_refs?: readonly TemplateRef[]
	readonly template_refs_exempt?: boolean
}
export type StoryLineKind = "bright" | "dark" | "subplot" | "red-herring"
export interface StoryLine {
	readonly id: string
	readonly kind: StoryLineKind
	readonly objective: string
	readonly current_state: string
	readonly next_milestone: string | null
	readonly hidden_information: string | null
	readonly planned_reveal: number | null
	readonly active: boolean
}
export type ForeshadowState = "planted" | "partial" | "revealed" | "subverted"
export interface Foreshadowing {
	readonly id: string
	readonly summary: string
	readonly planted_in_chapter: number
	readonly state: ForeshadowState
	readonly revealed_in_chapter: number | null
	readonly owner_line: string | null
}
export type ThreadState = "open" | "in_progress" | "resolved" | "abandoned"
export interface UnresolvedThread {
	readonly id: string
	readonly summary: string
	readonly state: ThreadState
	readonly opened_in_chapter: number
	readonly resolved_in_chapter: number | null
	readonly owner_line: string | null
}
export interface TimelineEvent {
	readonly id: string
	readonly at_chapter: number
	readonly t_offset: string | null
	readonly summary: string
	readonly characters: readonly string[]
	readonly line: string | null
}
export type CanonChangeStatus = "draft" | "validated" | "approved" | "deprecated" | "contradicted"
export type CanonChangeKind =
	| "character_belief_added"
	| "character_belief_revised"
	| "world_fact_added"
	| "foreshadowing_planted"
	| "foreshadowing_revealed"
	| "thread_opened"
	| "thread_resolved"
	| "timeline_event"
export interface CanonChange {
	readonly id: string
	readonly kind: CanonChangeKind
	readonly status: CanonChangeStatus
	readonly proposed_in_chapter: number
	readonly approved_in_chapter: number | null
	readonly proposed_by: "writer" | "author"
	readonly target: string
	readonly payload: Record<string, unknown>
	readonly rationale: string
	readonly provenance: {
		readonly proposal_file: string
		readonly chapter_file: string
	}
}

export class SchemaValidationError extends Error {
	constructor(
		message: string,
		readonly path: string,
	) {
		super(`${path}: ${message}`)
	}
}

export function validateNonEmpty(value: unknown, path: string): string {
	if (typeof value !== "string") throw new SchemaValidationError("expected string", path)
	if (value.length === 0) throw new SchemaValidationError("must not be empty", path)
	return value
}

export function validateEnum<T extends string>(
	value: unknown,
	allowed: readonly T[],
	path: string,
): T {
	if (typeof value !== "string" || !(allowed as readonly string[]).includes(value))
		throw new SchemaValidationError(`must be one of ${allowed.join(", ")}`, path)
	return value as T
}

export function validateStringArray(value: unknown, path: string): readonly string[] {
	if (!Array.isArray(value) || !value.every((x) => typeof x === "string"))
		throw new SchemaValidationError("expected string[]", path)
	return value as string[]
}

export function validateRecord(value: unknown, path: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new SchemaValidationError("expected object", path)
	return value as Record<string, unknown>
}
