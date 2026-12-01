import path from "path";
import { toPosix } from "../../../base/path.js";
import { commandWith } from "../../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { DEFAULT_PROJECT, projectStem } from "../../config/config.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoFile } from "../../rojo/rojo.js";
import { rojoPathTarget } from "../../rojo/rojo-project.js";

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
			if (
				!RojoFile.at(toPosix(target), config.syncRules).isProject ||
				(await this.fileSystemService.exists(target))
			)
				continue;
			const stem = projectStem(target);
			const owner = await this.configBeside(target, stem);
			if (owner === undefined) continue;
			const sameFolder = path.dirname(owner) === configDir;
			const reference =
				sameFolder && stem !== DEFAULT_PROJECT
					? stem
					: toPosix(path.relative(configDir, owner));
			const command = commandWith("rogen write", reference);
			found.push(
				warningDiagnostic(
					"output.mountedProjectMissing",
					{ resource: config.file },
					`the tree mounts ${toPosix(path.relative(configDir, target))}, which ${toPosix(path.relative(configDir, owner))} writes and nobody has written yet, so Rojo can't read it. Run '${command}'.`,
					[{ run: { command, cwd: configDir } }]
				)
			);
		}
		return found;
	}

	private async configBeside(
		projectFile: string,
		stem: string
	): Promise<string | undefined> {
		for (const extension of ["json", "jsonc"]) {
			const candidate = path.join(
				path.dirname(projectFile),
				`${stem}.rogen.${extension}`
			);
			if (await this.fileSystemService.isFile(candidate))
				return candidate;
		}
		return undefined;
	}
}
