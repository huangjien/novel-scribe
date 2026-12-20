import { resolve } from "node:path"
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"
import {
	findModelConfigPath,
	loadModelConfig,
	QualityError,
	resolveRolePair,
} from "../../core/quality.ts"
import { createPiModelRegistry } from "./model-runtime.ts"

export async function createPiStageContext(
	repo: string,
	configFlag?: string,
): Promise<ExtensionCommandContext> {
	const configPath = configFlag ? resolve(configFlag) : findModelConfigPath(repo, process.cwd())
	const config = loadModelConfig(configPath)
	const pair = resolveRolePair(config)
	const registry = await createPiModelRegistry()
	const model = registry.find(pair.producer.provider, pair.producer.model)
	if (!model) {
		throw new QualityError(
			"MODEL_NOT_FOUND",
			`producer model not available: ${pair.producer.provider}/${pair.producer.model}`,
		)
	}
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
