import path from "path";
import { relativeTo, samePath, toPosix } from "../../../base/path.js";
import { commandWith, quotedCommand } from "../../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { ConfigService } from "../../config/config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoFile } from "../../rojo/rojo.js";
import { RojoPath, rojoPathTarget } from "../../rojo/rojo-project.js";

export class UnwrittenMounts {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@ConfigService private readonly configService: ConfigService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService
	) {}

	async diagnostics(config: ResolvedConfig): Promise<Diagnostic[]> {
		const { cwd } = this.environmentService;
		const found: Diagnostic[] = [];
		for (const { path: mounted } of config.project.mountedPaths()) {
			const target = path.resolve(
				config.projectDir,
				rojoPathTarget(mounted)
			);
			const shown = toPosix(relativeTo(cwd, target));
			const folder = await this.fileSystemService.isDirectory(target);
			const owner = folder
				? await this.folderWriter(target)
				: await this.projectWriter(config, mounted, target);
			if (owner === undefined) {
				if (
					typeof mounted === "string" &&
					!(await this.fileSystemService.exists(target))
				)
					found.push(
						warningDiagnostic(
							"tree.mountMissing",
							{ resource: config.file },
							`the tree mounts ${shown}, which doesn't exist, so Rojo can't build or serve the project until it does. Install or compile what makes it, or remove the mount.`
						)
					);
				continue;
			}
			if (samePath(owner, config.file)) continue;
			const ownerShown = toPosix(relativeTo(cwd, owner));
			const command = commandWith(
				"rogen write",
				await this.configService.referenceTo(owner, cwd)
			);
			found.push(
				warningDiagnostic(
					"output.mountedProjectMissing",
					{ resource: config.file },
					folder
						? `the tree mounts the folder ${shown}, whose project file ${ownerShown} writes and nobody has written yet, so Rojo reads the folder as plain files, ${path.basename(owner)} among them. Run ${quotedCommand(command)}.`
						: `the tree mounts ${shown}, which ${ownerShown} writes and nobody has written yet, so Rojo can't read it. Run ${quotedCommand(command)}.`,
					[{ run: { command, cwd } }]
				)
			);
		}
		return found;
	}

	private async folderWriter(folder: string): Promise<string | undefined> {
		for (const name of RojoFile.DEFAULT_PROJECTS)
			if (await this.fileSystemService.exists(path.join(folder, name)))
				return undefined;
		return this.configService.writerAt(folder);
	}

	private async projectWriter(
		config: ResolvedConfig,
		mounted: RojoPath,
		target: string
	): Promise<string | undefined> {
		if (
			typeof mounted !== "string" ||
			!target.endsWith(".project.json") ||
			!RojoFile.at(toPosix(target), config.syncRules).isProject ||
			(await this.fileSystemService.exists(target))
		)
			return undefined;
		return this.configService.writerAt(target);
	}
}
