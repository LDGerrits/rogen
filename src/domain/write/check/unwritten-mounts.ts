import path from "path";
import { samePath, toPosix } from "../../../base/path.js";
import { commandWith } from "../../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { DEFAULT_PROJECT, projectStem } from "../../config/config.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoFile } from "../../rojo/rojo.js";
import { RojoPath, rojoPathTarget } from "../../rojo/rojo-project.js";

export class UnwrittenMounts {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async diagnostics(config: ResolvedConfig): Promise<Diagnostic[]> {
		const configDir = path.dirname(config.file);
		const found: Diagnostic[] = [];
		for (const { path: mounted } of config.project.mountedPaths()) {
			const target = path.resolve(
				config.projectDir,
				rojoPathTarget(mounted)
			);
			const folder = await this.fileSystemService.isDirectory(target);
			const owner = folder
				? await this.folderWriter(target)
				: await this.projectWriter(config, mounted, target);
			if (owner === undefined || samePath(owner, config.file)) continue;
			const shown = toPosix(path.relative(configDir, target));
			const ownerShown = toPosix(path.relative(configDir, owner));
			const stem = projectStem(target);
			const reference = folder
				? shown
				: path.dirname(owner) === configDir && stem !== DEFAULT_PROJECT
					? stem
					: ownerShown;
			const command = commandWith("rogen write", reference);
			found.push(
				warningDiagnostic(
					"output.mountedProjectMissing",
					{ resource: config.file },
					folder
						? `the tree mounts the folder ${shown}, whose project file ${ownerShown} writes and nobody has written yet, so Rojo reads the folder as plain files, ${path.basename(owner)} among them. Run '${command}'.`
						: `the tree mounts ${shown}, which ${ownerShown} writes and nobody has written yet, so Rojo can't read it. Run '${command}'.`,
					[{ run: { command, cwd: configDir } }]
				)
			);
		}
		return found;
	}

	private async folderWriter(folder: string): Promise<string | undefined> {
		for (const name of RojoFile.DEFAULT_PROJECTS)
			if (await this.fileSystemService.exists(path.join(folder, name)))
				return undefined;
		return this.configBeside(folder, DEFAULT_PROJECT);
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
		return this.configBeside(path.dirname(target), projectStem(target));
	}

	private async configBeside(
		folder: string,
		stem: string
	): Promise<string | undefined> {
		for (const extension of ["json", "jsonc"]) {
			const candidate = path.join(folder, `${stem}.rogen.${extension}`);
			if (await this.fileSystemService.isFile(candidate))
				return candidate;
		}
		return undefined;
	}
}
