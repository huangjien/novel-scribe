import { DEFAULT_LANGUAGE, toolStrings } from "../i18n/index.ts"

export function toolMeta(name: string) {
	const strings = toolStrings(DEFAULT_LANGUAGE, name)
	return { name, ...strings, promptGuidelines: [...strings.promptGuidelines] }
}

export function textResult(text: string, details: Record<string, unknown>) {
	return { content: [{ type: "text" as const, text }], details }
}

export function extractTextFromResult(result: {
	content: Array<{ type: string; text?: string }>
}): string {
	return result.content
		.filter((b) => b.type === "text")
		.map((b) => b.text ?? "")
		.join("")
}

export function formatRunSummary(
	lang: string,
	header: { readonly en: string; readonly zh: string },
	lines: readonly string[],
): string {
	const title = lang === "zh" ? header.zh : header.en
	return [title, ...lines].join("\n")
}
