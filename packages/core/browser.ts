import { spawn } from "node:child_process"

export function openInBrowser(pathOrUrl: string): Promise<void> {
	if (process.env.NOVEL_NO_OPEN === "1" || process.env.NOVEL_NO_OPEN === "true") {
		return Promise.resolve()
	}
	const command =
		process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open"
	const args = process.platform === "win32" ? ["/c", "start", "", pathOrUrl] : [pathOrUrl]
	const child = spawn(command, args, { stdio: "ignore", detached: true })
	const started = Promise.withResolvers<void>()
	child.once("error", started.reject)
	child.once("spawn", () => {
		child.unref()
		started.resolve()
	})
	return started.promise
}
