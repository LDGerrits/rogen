import path from "path";
import { samePath } from "../../../base/path.js";
import { tryWithAsync } from "../../../base/result.js";
import {
	FileSystemService,
	isFileType,
} from "../../../platform/file-system/file-system-service.js";
import { isConfigFileName, isSyncbackFileName } from "../../config/config.js";
import { ConfigService } from "../../config/config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	RojoProject,
	isProjectFileName,
	rojoPathTarget,
} from "../../rojo/rojo-project.js";

/**
 * What the other project files and configs beside a config mount, such as a
 * demo place. A config counts whether or not its project file is written yet.
 */
export class OtherProjectMounts {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@ConfigService private readonly configService: ConfigService
	) {}

	async of(config: ResolvedConfig): Promise<string[]> {
		if (config.routes.size > 0) return [];
		const folder = path.dirname(config.file);
		const listing = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(folder)
		);
		const mountsOf = (project: Pick<RojoProject, "mountedPaths">) =>
			project
				.mountedPaths()
				.map(({ path: target }) =>
					path.resolve(folder, rojoPathTarget(target))
				);
		const mounted: string[] = [];
		for (const [name, type] of listing.isOk() ? listing.value : []) {
			const file = path.join(folder, name);
			const isConfig = isConfigFileName(name);
			if (
				!isFileType(type) ||
				(isConfig
					? samePath(file, config.file)
					: !isProjectFileName(name) ||
						isSyncbackFileName(name) ||
						samePath(file, config.projectFile))
			)
				continue;
			if (isConfig) {
				const entry = await this.configService.read(file);
				if (entry.status !== "valid") continue;
				const { project, routes, sourcePaths } = entry.config;
				mounted.push(
					...mountsOf(project),
					...(routes.size > 0 ? sourcePaths : [])
				);
				continue;
			}
			const text = await tryWithAsync(() =>
				this.fileSystemService.readFile(file)
			);
			const project = text.isOk()
				? RojoProject.parse(text.value)
				: undefined;
			if (project?.isOk()) mounted.push(...mountsOf(project.value));
		}
		return mounted;
	}
}
