import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

interface PackageManifest {
	readonly version?: string
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const failures: string[] = []

function check(condition: boolean, message: string): void {
	if (condition) return
	failures.push(message)
	process.stderr.write(`FAIL: ${message}\n`)
}

function run(command: string, args: readonly string[]): void {
	const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env: process.env })
	if (result.status !== 0) {
		failures.push(`${command} ${args.join(" ")} exited ${result.status ?? "null"}`)
	}
}

const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageManifest
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as PackageManifest
const version = manifest.version ?? ""
check(version.length > 0, "package.json version is missing")
check(version === lock.version, `package-lock.json version ${lock.version} != ${version}`)

const cli = spawnSync(
	process.execPath,
	["--experimental-strip-types", join(root, "packages", "cli", "novel.ts"), "--version"],
	{ cwd: root, encoding: "utf8" },
)
check(cli.status === 0, "novel --version failed")
check(cli.stdout.trim() === version, `novel --version ${cli.stdout.trim()} != ${version}`)

for (const file of [
	"docs/migration-v0.8.0.md",
	"docs/adr/0016-pstack-product-migration.md",
	"docs/plans/2026-12-20-pstack-product-migration-design.md",
	"templates/status/index.html",
	"packages/adapters/skills/novel/SKILL.md",
	"packages/adapters/agents/novel-orchestrator.md",
	"bin/novel",
]) {
	check(existsSync(join(root, file)), `required release artifact missing: ${file}`)
}

run("npm", ["run", "check"])
run("npm", ["test"])
run("npm", ["run", "eval"])

if (failures.length > 0) {
	process.stderr.write(`release-check: ${failures.length} failure(s)\n`)
	process.exit(1)
}
process.stdout.write(`release-check: OK (v${version})\n`)
