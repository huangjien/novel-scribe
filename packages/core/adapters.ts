import type { EditorResult } from "./editor/open.ts"
import type { ModelRef, ModelRole } from "./quality.ts"

export interface ModelMessage {
	readonly role: "user" | "assistant" | "system"
	readonly content: string
}

export interface ModelRequest {
	readonly role: ModelRole
	readonly system: string
	readonly messages: readonly ModelMessage[]
	readonly signal?: AbortSignal
}

export interface ModelResponse {
	readonly text: string
	readonly model?: ModelRef
	readonly usage?: Readonly<Record<string, number>>
}

export interface ModelClient {
	complete(request: ModelRequest): Promise<ModelResponse>
}

export interface EditorClient {
	open(filePath: string): Promise<EditorResult>
}

export interface BrowserClient {
	open(pathOrUrl: string): Promise<void>
}

export interface RuntimeEnv {
	readonly cwd: string
	readonly now: () => Date
	readonly model: ModelClient
	readonly editor: EditorClient
	readonly browser: BrowserClient
	readonly notify: (message: string, level?: "info" | "warning" | "error") => void
}
