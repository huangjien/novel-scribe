import { ModelRegistry, ModelRuntime } from "@earendil-works/pi-coding-agent"

export async function createPiModelRegistry(): Promise<ModelRegistry> {
	const runtime = await ModelRuntime.create({ allowModelNetwork: false, refreshOnCreate: false })
	return new ModelRegistry(runtime)
}
