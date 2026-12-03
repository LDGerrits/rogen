import { Diagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { InstantiationService } from "../../../platform/instantiation/instantiation-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoProjectFile } from "../../rojo/rojo-project.js";
import { ConfigSpelling } from "./config-spelling.js";
import { ProjectFileStaleness } from "./project-file-staleness.js";
import { UnwrittenMounts } from "./unwritten-mounts.js";

export class ConfigWarnings {
	constructor(
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {}

	async diagnostics(
		config: ResolvedConfig,
		expected: () => Promise<RojoProjectFile | undefined>
	): Promise<Diagnostic[]> {
		const stale = await this.instantiationService
			.createInstance(ProjectFileStaleness)
			.diagnostic(config, expected);
		return [
			...(await this.instantiationService
				.createInstance(UnwrittenMounts)
				.diagnostics(config)),
			...(await this.instantiationService
				.createInstance(ConfigSpelling)
				.diagnostics(config)),
			...(stale ? [stale] : []),
		];
	}
}
