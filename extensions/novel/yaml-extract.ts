/** Extract the first ```yaml / ```yml fenced block from LLM output. */

const YAML_BLOCK_RE = /```\s*(?:yaml|yml)\s*\n([\s\S]*?)```/i

/** Returns the trimmed body of the first match, or null when no block exists. */
export const extractYamlBlock = (llmOutput: string): string | null => {
	const m = YAML_BLOCK_RE.exec(llmOutput)
	return m?.[1] === undefined ? null : m[1].trim()
}
