import { type ModelRef, QualityError } from "./quality.ts"

export interface ChainRun<T> {
	readonly result: T
	readonly used: ModelRef
}

/**
 * Runs `attempt` against each model ref in order. Any thrown error (auth,
 * insufficient balance, network, model missing from the registry, …) moves to
 * the next candidate; the chain is exhausted only when every candidate failed.
 * When `options.waitMs` is set, a failed candidate is followed by that delay
 * before the next attempt (never after the last candidate). Retry policy stays
 * deterministic — no LLM involvement.
 */
export async function runWithModelChain<T>(
	chain: readonly ModelRef[],
	role: string,
	attempt: (ref: ModelRef) => Promise<T>,
	options: { readonly waitMs?: number } = {},
): Promise<ChainRun<T>> {
	let lastError: unknown
	for (const [index, ref] of chain.entries()) {
		try {
			return { result: await attempt(ref), used: ref }
		} catch (error) {
			lastError = error
		}
		if (options.waitMs && index < chain.length - 1) {
			const { promise, resolve } = Promise.withResolvers<void>()
			setTimeout(resolve, options.waitMs)
			await promise
		}
	}
	const tried = chain.map((ref) => `${ref.provider}/${ref.model}`).join(" → ")
	const reason = lastError instanceof Error ? lastError.message : String(lastError)
	throw new QualityError("MODEL_CHAIN_EXHAUSTED", `${role} chain exhausted [${tried}]: ${reason}`)
}

/** First chain entry whose lookup returns a value; null when none resolve. */
export function findFirstAvailable<T>(
	chain: readonly ModelRef[],
	lookup: (ref: ModelRef) => T | undefined,
): { readonly ref: ModelRef; readonly value: T } | null {
	for (const ref of chain) {
		const value = lookup(ref)
		if (value !== undefined) return { ref, value }
	}
	return null
}
