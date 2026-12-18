import { tryWithAsync } from "../../../base/result.js";
import { relativeTo, toPosix } from "../../../base/path.js";
import { commandWith, quotedCommand } from "../../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { ConfigService } from "../../config/config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoProjectFile } from "../../rojo/rojo-project.js";
import { OutputWriter } from "../output-writer.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";

export class ProjectFileStaleness {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@ConfigService private readonly configService: ConfigService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService
	) {}

	async isMissing(config: ResolvedConfig): Promise<boolean> {
		return (
			!config.isAdopted &&
			!(await this.fileSystemService.exists(config.projectFile))
		);
	}

	async diagnostic(
		config: ResolvedConfig,
		expected: () => Promise<RojoProjectFile | undefined>
	): Promise<Diagnostic | undefined> {
		const { projectFile } = config;
		if (config.isAdopted) return undefined;
		const { cwd } = this.environmentService;
		const command = commandWith(
			"rogen write",
			await this.configService.referenceTo(config.file, cwd)
		);
		const onDisk = await tryWithAsync(async () =>
			(await this.fileSystemService.isFile(projectFile))
				? await this.fileSystemService.readFile(projectFile)
				: undefined
		);
		if (onDisk.isErr() || onDisk.value === undefined) return undefined;
		const file = await expected();
		if (!file || onDisk.value === OutputWriter.textOf(file))
			return undefined;
		return warningDiagnostic(
			"output.differs",
			{ resource: projectFile },
			`this file differs from what its config writes. Run ${quotedCommand(command)}; to change it, edit ${toPosix(relativeTo(cwd, config.file))}.`,
			[{ run: { command, cwd } }]
		);
	}
}
