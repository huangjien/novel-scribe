import { resolve } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import { findFirstAvailable } from "../../core/model-chain.ts"
import {
	findModelConfigPath,
	loadModelConfig,
	QualityError,
	resolveRoleChains,
} from "../../core/quality.ts"
import { createPiModelRegistry } from "./model-runtime.ts"

export async function createPiStageContext(
	repo: string,
	configFlag?: string,
): Promise<ExtensionCommandContext> {
	const configPath = configFlag ? resolve(configFlag) : findModelConfigPath(repo, process.cwd())
	const config = loadModelConfig(configPath)
	const chains = resolveRoleChains(config)
	const registry = await createPiModelRegistry()
	const producerChain = [chains.producer.primary, ...chains.producer.fallbacks]
	const picked = findFirstAvailable(producerChain, (ref) => registry.find(ref.provider, ref.model))
	if (!picked) {
		const tried = producerChain.map((ref) => `${ref.provider}/${ref.model}`).join(" → ")
		throw new QualityError("MODEL_NOT_FOUND", `no producer model available in chain: ${tried}`)
	}
	const model = picked.value
	return {
		cwd: repo,
		model,
		modelRegistry: registry,
		ui: {
			notify: () => {},
			setStatus: () => {},
			setWidget: () => {},
			clearStatus: () => {},
			clearWidget: () => {},
		},
	} as unknown as ExtensionCommandContext
}
