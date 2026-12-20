import { describe, expect, it, vi } from "vitest"
import { findFirstAvailable, runWithModelChain } from "../packages/core/model-chain.ts"
import { type ModelRef, QualityError } from "../packages/core/quality.ts"

const CHAIN: readonly ModelRef[] = [
	{ provider: "openai", model: "gpt-6-astra" },
	{ provider: "zai", model: "glm-5.3-flash" },
]

describe("runWithModelChain", () => {
	it("returns the first candidate's result on success", async () => {
		const run = await runWithModelChain(CHAIN, "qc", async (ref) => `ok:${ref.model}`)
		expect(run.result).toBe("ok:gpt-6-astra")
		expect(run.used).toEqual(CHAIN[0])
	})

	it("falls through to the next candidate when the current one throws", async () => {
		const attempted: string[] = []
		const run = await runWithModelChain(CHAIN, "qc", async (ref) => {
			attempted.push(ref.model)
			if (ref === CHAIN[0]) throw new Error("401 invalid api key")
			return "recovered"
		})
		expect(attempted).toEqual(["gpt-6-astra", "glm-5.3-flash"])
		expect(run.result).toBe("recovered")
		expect(run.used).toEqual(CHAIN[1])
	})

	it("throws MODEL_CHAIN_EXHAUSTED with the chain and last error once every candidate fails", async () => {
		let attempts = 0
		try {
			await runWithModelChain(CHAIN, "qc", async () => {
				attempts += 1
				throw new Error("402 insufficient balance")
			})
			expect.unreachable("exhausted chain must throw")
		} catch (error) {
			expect(error).toBeInstanceOf(QualityError)
			expect((error as QualityError).code).toBe("MODEL_CHAIN_EXHAUSTED")
			expect((error as QualityError).message).toContain("openai/gpt-6-astra → zai/glm-5.3-flash")
			expect((error as QualityError).message).toContain("insufficient balance")
		}
		expect(attempts).toBe(2)
	})

	it("waits the configured delay before the retry attempt", async () => {
		vi.useFakeTimers()
		try {
			const promise = runWithModelChain(
				CHAIN,
				"qc",
				async (ref) => {
					if (ref === CHAIN[0]) throw new Error("429 rate limited")
					return "ok"
				},
				{ waitMs: 10_000 },
			)
			await vi.advanceTimersByTimeAsync(10_000)
			const run = await promise
			expect(run.result).toBe("ok")
			expect(run.used).toEqual(CHAIN[1])
		} finally {
			vi.useRealTimers()
		}
	})

	it("does not wait after the final candidate fails", async () => {
		vi.useFakeTimers()
		try {
			const promise = runWithModelChain(
				CHAIN,
				"qc",
				async () => {
					throw new Error("402 insufficient balance")
				},
				{ waitMs: 10_000 },
			)
			await vi.advanceTimersByTimeAsync(10_000)
			await expect(promise).rejects.toMatchObject({ code: "MODEL_CHAIN_EXHAUSTED" })
			expect(vi.getTimerCount()).toBe(0)
		} finally {
			vi.useRealTimers()
		}
	})
})

describe("findFirstAvailable", () => {
	it("picks the first entry the lookup resolves", () => {
		const picked = findFirstAvailable(CHAIN, (ref) =>
			ref.model === "gpt-6-astra" ? undefined : { id: ref.model },
		)
		expect(picked?.ref).toEqual(CHAIN[1])
		expect(picked?.value).toEqual({ id: "glm-5.3-flash" })
	})

	it("returns null when no entry resolves", () => {
		expect(findFirstAvailable(CHAIN, () => undefined)).toBeNull()
	})
})
