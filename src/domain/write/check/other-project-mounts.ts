import path from "path";
import { samePath } from "../../../base/path.js";
import { tryWithAsync } from "../../../base/result.js";
import {
	FileSystemService,
	isFileType,
} from "../../../platform/file-system/file-system-service.js";
import { parse } from "../../../base/jsonc.js";
import { isObject } from "../../../base/objects.js";
import {
	DEFAULT_SOURCE_PATH,
	isConfigFileName,
	isSyncbackFileName,
} from "../../config/config.js";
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
			const text = await tryWithAsync(() =>
				this.fileSystemService.readFile(file)
			);
			const project = text.isOk()
				? RojoProject.parse(text.value)
				: undefined;
			if (project?.isOk())
				for (const { path: target } of project.value.mountedPaths())
					mounted.push(path.resolve(folder, rojoPathTarget(target)));
			if (isConfig && text.isOk())
				mounted.push(
					...routedSourcePaths(text.value).map((source) =>
						path.resolve(folder, source)
					)
				);
		}
		return mounted;
	}
}

function routedSourcePaths(text: string): string[] {
	const config = parse(text);
	if (
		config.isErr() ||
		!isObject(config.value) ||
		!isObject(config.value.routes) ||
		Object.keys(config.value.routes).length === 0
	)
		return [];
	const { sourcePaths } = config.value;
	return Array.isArray(sourcePaths)
		? sourcePaths.filter((source) => typeof source === "string")
		: [DEFAULT_SOURCE_PATH];
}
