import path from "path";
import { parse } from "../../base/jsonc.js";
import { isObject } from "../../base/objects.js";
import { joinPosix } from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	FileType,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { IndexReader } from "../../platform/file-system/index-service.js";
import { DEFAULT_CONFIG_FILE_NAMES } from "../config/config.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { RojoFile } from "../rojo/rojo.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

export class NestedProjects {
	constructor(
		private readonly index: IndexReader,
		@FileSystemService private readonly fileReader: FileSystemService
	) {}

	async of(config: ResolvedConfig): Promise<ReadonlyMap<string, string>> {
		const files = config.sourcePaths.flatMap((sourcePath) =>
			this.projectsIn(sourcePath, config)
		);
		const names = await Promise.all(
			files.map(async (file) => [file, await this.nameOf(file)] as const)
		);
		return new Map(
			names.filter((named): named is [string, string] => !!named[1])
		);
	}

	async dataModelsOf(config: ResolvedConfig): Promise<ReadonlySet<string>> {
		const files = config.sourcePaths.flatMap((sourcePath) =>
			this.projectsIn(sourcePath, config, true)
		);
		const roots = await Promise.all(
			files.map(
				async (file) => [file, await this.isDataModel(file)] as const
			)
		);
		return new Set(
			roots.filter(([, isDataModel]) => isDataModel).map(([file]) => file)
		);
	}

	private projectsIn(
		dir: string,
		config: ResolvedConfig,
		withConfigs = false
	): string[] {
		const listing: ReadonlyMap<string, FileType> =
			this.index.getEntries(dir) ?? new Map();
		return [...listing].flatMap(([name, type]) => {
			if (isDirectoryType(type))
				return this.projectsIn(
					path.join(dir, name),
					config,
					withConfigs
				);
			const source = joinPosix(dir, name);
			return isFileType(type) &&
				(RojoFile.at(source, config.syncRules).isProject ||
					(withConfigs && DEFAULT_CONFIG_FILE_NAMES.includes(name)))
				? [source]
				: [];
		});
	}

	private async isDataModel(file: string): Promise<boolean> {
		const project = await this.objectIn(file);
		if (!project) return false;
		const { routes, tree } = project;
		if (isObject(routes) && Object.keys(routes).length > 0) return true;
		return (
			tree === undefined ||
			(isObject(tree) && tree.$className === "DataModel")
		);
	}

	private async nameOf(file: string): Promise<string | undefined> {
		const name = (await this.objectIn(file))?.name;
		return typeof name === "string" && name !== "" ? name : undefined;
	}

	private async objectIn(
		file: string
	): Promise<Record<string, unknown> | undefined> {
		const text = await tryWithAsync(() => this.fileReader.readFile(file));
		if (text.isErr()) return undefined;
		const project = parse(text.value);
		return project.isOk() && isObject(project.value)
			? project.value
			: undefined;
	}
}
