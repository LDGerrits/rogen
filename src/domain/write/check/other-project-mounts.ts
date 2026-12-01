import path from "path";
import { samePath } from "../../../base/path.js";
import { tryWithAsync } from "../../../base/result.js";
import {
	FileSystemService,
	isFileType,
} from "../../../platform/file-system/file-system-service.js";
import { isSyncbackFileName } from "../../config/config.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	RojoProject,
	isProjectFileName,
	rojoPathTarget,
} from "../../rojo/rojo-project.js";

/** What the other project files beside a config mount, such as a demo place. */
export class OtherProjectMounts {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async of(config: ResolvedConfig): Promise<string[]> {
		if (config.routes.size > 0) return [];
		const folder = path.dirname(config.file);
		const listing = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(folder)
		);
		const mounted: string[] = [];
		for (const [name, type] of listing.isOk() ? listing.value : []) {
			const file = path.join(folder, name);
			if (
				!isFileType(type) ||
				!isProjectFileName(name) ||
				isSyncbackFileName(name) ||
				samePath(file, config.projectFile)
			)
				continue;
			const text = await tryWithAsync(() =>
				this.fileSystemService.readFile(file)
			);
			const project = text.isOk()
				? RojoProject.parse(text.value)
				: undefined;
			if (project?.isOk())
				for (const { path: target } of project.value.mountedPaths())
					mounted.push(path.resolve(folder, rojoPathTarget(target)));
		}
		return mounted;
	}
}
