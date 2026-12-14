import path from "path";
import { tryWithAsync } from "../../base/result.js";
import { joinedWithAnd } from "../../base/strings.js";
import { joinPosix } from "../../base/path.js";
import {
	FileSystemService,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { configFileName, projectStem } from "../config/config.js";
import { isProjectFileName, projectFileName } from "../rojo/rojo-project.js";
import { keepLine } from "./project-template.js";

export class ProjectFiles {
	constructor(
		private readonly directory: string,
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	// The project files a clone needs and no config writes: the ones in
	// nested folders and the places init leaves alone.
	async handWritten(
		generated: readonly string[],
		skipped: readonly string[]
	): Promise<string[]> {
		const found: string[] = [];
		const visit = async (folder: string): Promise<void> => {
			const entries = await tryWithAsync(() =>
				this.fileSystemService.readDirectory(
					path.join(this.directory, folder)
				)
			);
			const names = new Set(entries.unwrapOr([]).map(([name]) => name));
			const written = (name: string) => {
				const stem = projectStem(name);
				return (
					name === projectFileName(stem) &&
					[configFileName(stem), `${configFileName(stem)}c`].some(
						(config) => names.has(config)
					)
				);
			};
			for (const [name, type] of entries.unwrapOr([])) {
				const relative = joinPosix(folder, name);
				if (isDirectoryType(type)) {
					if (
						!name.startsWith(".") &&
						name !== "node_modules" &&
						!skipped.includes(relative)
					)
						await visit(relative);
				} else if (
					isProjectFileName(name) &&
					!written(name) &&
					!generated.includes(relative)
				)
					found.push(relative);
			}
		};
		await visit(".");
		return found.sort();
	}

	// The folders of the project files below this one that are places of
	// their own: a place has its own config, and nothing mounts it.
	async nestedPlaces(skipped: readonly string[]): Promise<string[]> {
		const found = (await this.handWritten([], skipped)).filter((file) =>
			file.includes("/")
		);
		const roots = await Promise.all(
			found.map(async (file) => {
				const text = await tryWithAsync(() =>
					this.fileSystemService.readFile(
						path.join(this.directory, file)
					)
				);
				return (
					text.isOk() &&
					/"\$className"\s*:\s*"DataModel"/.test(text.value)
				);
			})
		);
		return found
			.filter((_, at) => roots[at])
			.map((file) => path.posix.dirname(file))
			.sort();
	}

	// Whether a Wally package that isn't private sits here.
	async published(): Promise<boolean> {
		const manifest = await tryWithAsync(() =>
			this.fileSystemService.readFile(
				path.join(this.directory, "wally.toml")
			)
		);
		return (
			manifest.isOk() && !/^\s*private\s*=\s*true\b/m.test(manifest.value)
		);
	}

	async projectFilesHint(
		handWritten: readonly string[] = [],
		published = false
	): Promise<string | undefined> {
		if (published) return undefined;
		const text = await tryWithAsync(() =>
			this.fileSystemService.readFile(
				path.join(this.directory, ".gitignore")
			)
		);
		if (text.isErr()) return undefined;
		const listed = text.value
			.split(/\r?\n/)
			.map((line) => line.trim())
			.includes("*.project.json");
		if (listed) return undefined;
		const kept = joinedWithAnd(handWritten.map(keepLine));
		return handWritten.length === 0
			? "Add *.project.json to .gitignore: Rogen writes those files, and they change with the tree. A clone runs 'rogen write' to make them."
			: `Add *.project.json to .gitignore, then ${kept} for the project files you wrote by hand. Rogen writes the others, and they change with the tree. A clone runs 'rogen write' to make them.`;
	}
}
