import { configStem, isConfigFileName } from "./config.js";
import { ConfigDiscovery } from "./config-discovery.js";
import { PickedFolder } from "./core-config-selection.js";

export class HereFolder implements PickedFolder {
	private current: readonly string[] = [];

	constructor(
		readonly directory: string,
		private readonly discovery: ConfigDiscovery
	) {}

	async list(): Promise<readonly string[]> {
		const listed = await this.discovery.list(this.directory);
		const kept = new Map<string | undefined, string>();
		for (const file of listed) {
			const stem = configStem(file);
			if (!kept.has(stem) || this.current.includes(file))
				kept.set(stem, file);
		}
		this.current = [...kept.values()];
		return this.current;
	}

	holds(fileName: string): boolean {
		return isConfigFileName(fileName);
	}
}
