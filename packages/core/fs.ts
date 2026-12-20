import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

export function atomicWriteTextFile(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true })
	const tmpPath = `${path}.${process.pid}.${Date.now()}.tmp`
	try {
		writeFileSync(tmpPath, content, "utf8")
		renameSync(tmpPath, path)
	} catch (error) {
		if (existsSync(tmpPath)) unlinkSync(tmpPath)
		throw error
	}
}
