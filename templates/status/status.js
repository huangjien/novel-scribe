const POLL_MS = 2000

function esc(value) {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;")
}

function renderMetric(label, value) {
	return `<div class="metric"><span class="muted">${esc(label)}</span><strong>${esc(value)}</strong></div>`
}

function renderTables(status) {
	const volumes = Object.entries(status.volumes ?? {})
	const volumeHtml =
		volumes.length === 0
			? '<p class="muted">No volumes.</p>'
			: `<table><thead><tr><th>id</th><th>title</th><th>status</th><th>current</th><th>range</th></tr></thead><tbody>${volumes
					.map(
						([id, volume]) =>
							`<tr><td>${esc(id)}</td><td>${esc(volume.title)}</td><td>${esc(volume.status)}</td><td>${esc(volume.current_chapter ?? "-")}</td><td>${esc((volume.chapter_range ?? []).join(".."))}</td></tr>`,
					)
					.join("")}</tbody></table>`
	const chapters = Object.entries(status.chapters ?? {})
	const chapterHtml =
		chapters.length === 0
			? '<p class="muted">No chapters.</p>'
			: `<table><thead><tr><th>id</th><th>volume</th><th>status</th><th>words</th><th>quality</th><th>file</th></tr></thead><tbody>${chapters
					.map(([id, chapter]) => {
						const quality = chapter.quality
							? `${chapter.quality.verdict} ${chapter.quality.score ?? "-"}`
							: "-"
						return `<tr><td>${esc(id)}</td><td>${esc(chapter.volume)}</td><td>${esc(chapter.status)}</td><td>${esc(chapter.word_count)}</td><td>${esc(quality)}</td><td>${esc(chapter.file)}</td></tr>`
					})
					.join("")}</tbody></table>`
	document.getElementById("volumes").innerHTML = volumeHtml
	document.getElementById("chapters").innerHTML = chapterHtml
}

function renderStatus(data) {
	const error = document.getElementById("error")
	const first = document.getElementById("first")
	if (!data.initialized) {
		error.textContent = `状态文件尚未初始化：${data.reason ?? "unknown"}`
		first.innerHTML = ""
		document.getElementById("volumes").innerHTML = ""
		document.getElementById("chapters").innerHTML = ""
		return
	}
	error.textContent = ""
	const status = data.status
	const project = status.project ?? {}
	const run = status.current_run
	first.innerHTML = [
		renderMetric("project", `${project.title ?? project.id ?? "-"} (${project.status ?? "-"})`),
		renderMetric("active volume", project.active_volume ?? "-"),
		renderMetric("current chapter", project.current_chapter ?? "-"),
		renderMetric("current run", run ? `${run.step} / ${run.status}` : "idle"),
		renderMetric("updated", project.updated_at ?? "-"),
		renderMetric("adapter", run?.adapter ?? "-"),
	].join("")
	renderTables(status)
}

async function poll() {
	try {
		const response = await fetch("/api/status", { cache: "no-store" })
		renderStatus(await response.json())
	} catch (error) {
		document.getElementById("error").textContent = String(error)
	}
}

if (window.__NOVEL_STATUS__) {
	renderStatus(window.__NOVEL_STATUS__)
} else {
	poll()
	setInterval(poll, POLL_MS)
}
