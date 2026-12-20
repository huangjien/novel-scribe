/** External-editor primitive (ADR-0002/Q8): $VISUAL → $EDITOR → platform default. */

import { spawn } from "node:child_process"
import { statSync } from "node:fs"

export interface EditorResult {
	readonly saved: boolean
	readonly exitCode: number | null
	readonly durationMs: number
	readonly beforeMtimeMs: number
	readonly afterMtimeMs: number
}
export type EditorInvocation = { readonly command: string; readonly args: string[] }
export type SpawnFn = typeof spawn
export type StatFn = typeof statSync

export interface EditorInjection {
	readonly spawn: SpawnFn
	readonly stat: StatFn
}

const defaultInjection: EditorInjection = { spawn, stat: statSync }
const PLATFORM_DEFAULTS: Readonly<Partial<Record<NodeJS.Platform, EditorInvocation>>> = {
	darwin: { command: "open", args: ["-t"] },
	linux: { command: "vi", args: [] },
	win32: { command: "notepad.exe", args: [] },
}
const POSIX_FALLBACK: EditorInvocation = { command: "vi", args: [] }

export function pickEditor(env: NodeJS.ProcessEnv = process.env): EditorInvocation {
	for (const key of ["VISUAL", "EDITOR"] as const) {
		const value = env[key]
		if (typeof value === "string" && value.trim().length > 0) return parseCommandString(value)
	}
	return PLATFORM_DEFAULTS[process.platform] ?? POSIX_FALLBACK
}
function parseCommandString(value: string): EditorInvocation {
	const parts = value.trim().split(/\s+/)
	return { command: parts[0] ?? "vi", args: parts.slice(1) }
}

export async function openInEditor(
	filePath: string,
	injection: EditorInjection = defaultInjection,
): Promise<EditorResult> {
	const { command, args } = pickEditor()
	const beforeMtimeMs = injection.stat(filePath).mtimeMs
	const startMs = Date.now()
	const child = injection.spawn(command, [...args, filePath], { stdio: "inherit", shell: false })
	const exitCode: number | null = await new Promise((resolve, reject) => {
		child.on("exit", (code) => resolve(code))
		child.on("error", reject)
	})
	const afterMtimeMs = injection.stat(filePath).mtimeMs
	return {
		saved: afterMtimeMs > beforeMtimeMs,
		exitCode,
		durationMs: Date.now() - startMs,
		beforeMtimeMs,
		afterMtimeMs,
	}
}
