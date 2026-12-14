import path from "path";
import { containsPosix, normalizeDir } from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import { utf8TextOf } from "../../base/strings.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { Language, Mount, PlannedFile } from "../toolchain/toolchain.js";
import { CodeFinder } from "./code-finder.js";
import { InitDirectory } from "./init-directory.js";
import { InitKind } from "./init-service.js";
import { ProjectCode, ProjectWrites } from "./project-code.js";
import { ProjectFiles } from "./project-files.js";
import {
	GITIGNORE,
	IgnoredFiles,
	ProjectTemplate,
} from "./project-template.js";
import { RobloxTsStarter } from "./roblox-ts-starter.js";
import { STANDARD_ROUTE_IDS } from "./starting-routes.js";

const defined = <T>(value: T | undefined): value is T => value !== undefined;

function ignoredFilesOf(
	directory: InitDirectory,
	language: Language,
	handWritten: readonly string[],
	published: boolean
): IgnoredFiles {
	const { workspace } = directory;
	const robloxTs = RobloxTsStarter.of(language) !== undefined;
	return {
		compiled: robloxTs
			? RobloxTsStarter.ignored(language.compiler?.outDir)
			: [],
		installed: [
			...(robloxTs || workspace.nodeModules ? ["node_modules"] : []),
			...(workspace.packageManager?.installedDirs ?? []),
		]
			.filter((dir) => !directory.trackedFolders.includes(dir))
			.map((dir) => `/${dir}`),
		handWritten,
		published,
	};
}

export class ProjectCodeReader {
	private readonly files: ProjectFiles;

	constructor(
		private readonly directory: InitDirectory,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.files = instantiationService.createInstance(
			ProjectFiles,
			directory.path
		);
	}

	mounts(language: Language): Mount[] {
		return [
			...language.mounts(),
			...this.directory.workspace.packageMounts(language),
		];
	}

	async code(
		language: Language,
		sourcePaths: readonly string[],
		compiledPath: string | undefined,
		mounts: readonly Mount[],
		outside: readonly string[]
	): Promise<ProjectCode> {
		const keySpellings = await this.instantiationService
			.createInstance(CodeFinder)
			.keySpellings(
				this.directory.path,
				sourcePaths,
				STANDARD_ROUTE_IDS.map((id) => language.routeKey(id))
			);
		return {
			language,
			sourcePaths,
			...(compiledPath && { compiledPath }),
			mounts,
			keySpellings,
			outside,
		};
	}

	outside(
		held: readonly string[],
		language: Language,
		skipped: readonly (string | undefined)[]
	): Promise<string[]> {
		return this.instantiationService
			.createInstance(CodeFinder)
			.codeOutside(
				this.directory.path,
				held.map(normalizeDir),
				[
					...this.directory.workspace.packageDirs,
					...language.reservedFolders,
					...skipped,
				]
					.filter(defined)
					.map(normalizeDir)
			);
	}

	async template(
		kind: InitKind,
		language: Language,
		generated: readonly string[],
		compiledPath: string | undefined
	): Promise<ProjectTemplate> {
		const { directory } = this;
		const handWritten = await this.files.handWritten(generated, [
			...directory.workspace.packageDirs,
			...(directory.workspace.packageManager?.installedDirs ?? []),
			...[compiledPath].filter(defined),
		]);
		return new ProjectTemplate(
			kind,
			path.basename(directory.path),
			ignoredFilesOf(
				directory,
				language,
				handWritten,
				await this.files.published()
			)
		);
	}

	async writes(
		planned: readonly PlannedFile[],
		sourcePaths: readonly string[],
		template: ProjectTemplate,
		skipGit: boolean
	): Promise<ProjectWrites> {
		const ignore = planned.some(
			({ fileName, addition }) =>
				fileName === GITIGNORE && addition === undefined
		);
		const existing = ignore
			? await tryWithAsync(() =>
					this.fileSystemService.readFileBytes(
						path.join(this.directory.path, GITIGNORE)
					)
				)
			: undefined;
		const text = existing?.isOk() ? utf8TextOf(existing.value) : undefined;
		const files = [
			...(await this.absent(planned)),
			...(text === undefined ? [] : template.ignoreAddition(text)),
		];
		return {
			files,
			emptyFolders: await this.emptyFolders(sourcePaths, files),
			skipGit,
			projectFilesHint:
				skipGit || (existing?.isOk() && text === undefined)
					? await this.files.projectFilesHint(
							template.ignored.handWritten,
							template.ignored.published
						)
					: undefined,
		};
	}

	private async absent(
		files: readonly PlannedFile[]
	): Promise<PlannedFile[]> {
		const there = await Promise.all(
			files.map(({ fileName }) =>
				this.fileSystemService.exists(
					path.join(this.directory.path, fileName)
				)
			)
		);
		return files.filter(
			(file, at) => file.addition !== undefined || !there[at]
		);
	}

	private async emptyFolders(
		folders: readonly string[],
		files: readonly PlannedFile[]
	): Promise<string[]> {
		const there = await Promise.all(
			folders.map((folder) =>
				this.fileSystemService.exists(
					path.join(this.directory.path, folder)
				)
			)
		);
		return folders.filter(
			(folder, at) =>
				!there[at] &&
				!files.some(({ fileName }) => containsPosix(folder, fileName))
		);
	}
}
