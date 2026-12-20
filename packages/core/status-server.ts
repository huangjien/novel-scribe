import { existsSync, readFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { PROJECT_STATUS_PATH, type ProjectStatusFile, readProjectStatus } from "./status.ts"

export const DEFAULT_STATUS_PORT = 4173
const DEFAULT_TEMPLATES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../templates")
const DEFAULT_STATUS_HTML =
	'<!doctype html><html><head><meta charset="utf-8"><title>novel status</title></head><body><h1>novel status</h1><pre id="status">loading...</pre><script src="/status.js"></script></body></html>'
const DEFAULT_STATUS_JS =
	"async function poll(){try{const r=await fetch('/api/status');const data=await r.json();document.getElementById('status').textContent=JSON.stringify(data,null,2)}catch(e){document.getElementById('status').textContent=String(e)}}poll();setInterval(poll,2000);"

export interface StatusApiResponse {
	readonly initialized: boolean
	readonly status?: ProjectStatusFile
	readonly reason?: string
}

export interface StatusServerOptions {
	readonly repo: string
	readonly host?: string
	readonly port?: number
	readonly templatesRoot?: string
}

export interface RunningStatusServer {
	readonly url: string
	readonly port: number
	readonly server: Server
	close(): Promise<void>
}

function send(res: ServerResponse, statusCode: number, contentType: string, body: string): void {
	res.writeHead(statusCode, { "content-type": contentType, "cache-control": "no-store" })
	res.end(body)
}

function readTemplate(templatesRoot: string, relative: string, fallback: string): string {
	const path = join(resolve(templatesRoot), relative)
	return existsSync(path) ? readFileSync(path, "utf8") : fallback
}

function readStatusApi(repo: string): StatusApiResponse {
	try {
		const status = readProjectStatus(repo)
		if (!status) {
			return { initialized: false, reason: `${PROJECT_STATUS_PATH} not found` }
		}
		return { initialized: true, status }
	} catch (error) {
		return {
			initialized: false,
			reason: error instanceof Error ? error.message : String(error),
		}
	}
}

export function renderStaticStatusHtml(
	repo: string,
	options: { readonly templatesRoot?: string } = {},
): string {
	const templatesRoot = options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT
	const html = readTemplate(templatesRoot, "status/index.html", DEFAULT_STATUS_HTML)
	const js = readTemplate(templatesRoot, "status/status.js", DEFAULT_STATUS_JS)
	const data = JSON.stringify(readStatusApi(resolve(repo))).replaceAll("<", "\\u003c")
	return html.replace(
		'<script src="/status.js"></script>',
		`<script>window.__NOVEL_STATUS__ = ${data}</script><script>${js}</script>`,
	)
}

export function createStatusServer(options: StatusServerOptions): Server {
	const repo = resolve(options.repo)
	const templatesRoot = options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT
	return createServer((req: IncomingMessage, res: ServerResponse) => {
		const url = req.url?.split("?")[0] ?? "/"
		if (req.method !== "GET") {
			send(res, 405, "text/plain; charset=utf-8", "method not allowed")
			return
		}
		if (url === "/" || url === "/index.html") {
			send(
				res,
				200,
				"text/html; charset=utf-8",
				readTemplate(templatesRoot, "status/index.html", DEFAULT_STATUS_HTML),
			)
			return
		}
		if (url === "/status.js") {
			send(
				res,
				200,
				"text/javascript; charset=utf-8",
				readTemplate(templatesRoot, "status/status.js", DEFAULT_STATUS_JS),
			)
			return
		}
		if (url === "/api/status") {
			const body = JSON.stringify(readStatusApi(repo), null, 2)
			send(res, 200, "application/json; charset=utf-8", body)
			return
		}
		send(res, 404, "text/plain; charset=utf-8", "not found")
	})
}

export function startStatusServer(options: StatusServerOptions): Promise<RunningStatusServer> {
	const server = createStatusServer(options)
	const host = options.host ?? "127.0.0.1"
	const port = options.port ?? DEFAULT_STATUS_PORT
	const started = Promise.withResolvers<RunningStatusServer>()
	server.once("error", started.reject)
	server.listen(port, host, () => {
		const address = server.address() as AddressInfo | null
		const actualPort = address?.port ?? port
		const url = `http://${host}:${actualPort}`
		started.resolve({
			url,
			port: actualPort,
			server,
			close: () => {
				const closed = Promise.withResolvers<void>()
				server.close((error) => (error ? closed.reject(error) : closed.resolve()))
				return closed.promise
			},
		})
	})
	return started.promise
}
