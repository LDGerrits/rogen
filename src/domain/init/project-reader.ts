import path from "path";
import { failureReason } from "../../base/errors.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	isFileType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";
import { JsoncComments } from "../../base/jsonc-comments.js";
import { joinPosix, normalizeDir } from "../../base/path.js";
import { isProjectFileName } from "../rojo/rojo-project.js";
import { RojoFile } from "../rojo/rojo.js";
import { StarterProject } from "./starter-project.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

const FIX_OR_MOVE = "Fix the file, or move it away to start a new project.";

export class ProjectReader {
	constructor(
		private readonly directory: string,
		@FileSystemService private readonly fileReader: FileSystemService
	) {}

	async read(
		fileName: string
	): Promise<Result<StarterProject, Diagnostic[]>> {
		const file = path.join(this.directory, fileName);
		const text = await tryWithAsync(() => this.fileReader.readFile(file));
		if (text.isErr())
			return err([
				this.unreadable(
					file,
					isMissingPath(text.error)
						? "this file does not exist, so it can't be lifted."
						: `couldn't read this file to lift it: ${failureReason(text.error)}. ${FIX_OR_MOVE}`
				),
			]);
		const project = StarterProject.parse(text.value);
		return project.isOk()
			? ok(project.value)
			: err([
					this.unreadable(
						file,
						`this is not a valid project file, so it can't be lifted: ${failureReason(project.error)} ${FIX_OR_MOVE}`
					),
				]);
	}

	async commentsIn(fileName: string): Promise<number> {
		const text = await tryWithAsync(() =>
			this.fileReader.readFile(path.join(this.directory, fileName))
		);
		return text.isOk() ? (JsoncComments.of(text.value)?.count ?? 0) : 0;
	}

	// A `$path` to a project file mounts what that project mounts.
	async mountedBy(targets: readonly string[]): Promise<string[]> {
		const found: string[] = [];
		const seen = new Set<string>();
		const visit = async (target: string): Promise<void> => {
			if (!isProjectFileName(path.posix.basename(target))) return;
			if (seen.has(target)) return;
			seen.add(target);
			const text = await tryWithAsync(() =>
				this.fileReader.readFile(path.join(this.directory, target))
			);
			const project = text.isOk()
				? StarterProject.parse(text.value)
				: undefined;
			if (!project?.isOk()) return;
			for (const folder of project.value.mountedFolders()) {
				const mounted = joinPosix(path.posix.dirname(target), folder);
				found.push(mounted);
				await visit(mounted);
			}
		};
		for (const target of targets) await visit(target);
		return found;
	}

	async withInitFolders(project: StarterProject): Promise<StarterProject> {
		const mounted = project.mountedFolders();
		const folders = [
			...new Set(
				mounted.flatMap((folder) => ProjectReader.foldersTo(folder))
			),
		];
		const listings = await Promise.all(
			folders.map(async (folder) => {
				const entries = await tryWithAsync(() =>
					this.fileReader.readDirectory(
						path.join(this.directory, folder)
					)
				);
				return entries.isOk()
					? entries.value.filter(([, type]) => isFileType(type))
					: [];
			})
		);
		const holds = listings.map((files) =>
			files.some(
				([name]) => /^init\./.test(name) && !name.endsWith(".d.ts")
			)
		);
		const projectFiles = [
			...mounted.filter((target) =>
				isProjectFileName(path.posix.basename(target))
			),
			...folders.flatMap((folder, at) =>
				listings[at]
					.filter(([name]) =>
						RojoFile.DEFAULT_PROJECTS.includes(name)
					)
					.map(([name]) => joinPosix(folder, name))
			),
		];
		const named = await Promise.all(
			projectFiles.map(async (file) => {
				const parsed = await this.read(file);
				return parsed.isOk() ? parsed.value.name : undefined;
			})
		);
		return project.withInitIn(
			folders.filter((_, at) => holds[at]),
			new Map(
				projectFiles.map((file, at) => [
					path.posix.dirname(file),
					named[at] ?? path.posix.basename(path.posix.dirname(file)),
				])
			)
		);
	}

	async withProjectsIn(
		project: StarterProject,
		folders: readonly string[]
	): Promise<StarterProject> {
		const found = await Promise.all(
			folders.map(async (folder) => {
				const entries = await tryWithAsync(() =>
					this.fileReader.readDirectory(
						path.join(this.directory, folder)
					)
				);
				const name = entries.isOk()
					? entries.value.find(
							([entry, type]) =>
								isFileType(type) &&
								RojoFile.DEFAULT_PROJECTS.includes(entry)
						)?.[0]
					: undefined;
				if (name === undefined) return [];
				const parsed = await this.read(joinPosix(folder, name));
				return [
					[
						normalizeDir(folder),
						(parsed.isOk() ? parsed.value.name : undefined) ??
							path.posix.basename(normalizeDir(folder)),
					] as const,
				];
			})
		);
		return project.withProjectNames(new Map(found.flat()));
	}

	private static foldersTo(target: string): string[] {
		const folders = [target];
		for (
			let up = path.posix.dirname(target);
			up !== "." && up !== "..";
			up = path.posix.dirname(up)
		)
			folders.push(up);
		return folders;
	}

	private unreadable(file: string, message: string): Diagnostic {
		return errorDiagnostic(
			"init.projectUnreadable",
			{ resource: file },
			message
		);
	}
}
