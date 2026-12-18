import { failureReason } from "../../base/errors.js";
import path from "path";
import { dirnamePosixOrEmpty, toPosix } from "../../base/path.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	errorDiagnostic,
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticCollector } from "../../platform/diagnostics/diagnostic-collector.js";
import {
	isDirectoryType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";
import {
	RojoFile,
	RojoMeta,
	ParsedMeta,
	RojoScriptSuffix,
} from "../rojo/rojo.js";
import { FolderMeta } from "./folder-meta.js";
import { Placement } from "./placement.js";
import { RoutedFile } from "./router.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

export class PlacementMeta {
	constructor(
		readonly folderMeta: readonly FolderMeta[],
		private readonly runContexts: ReadonlyMap<string, unknown>,
		private readonly scriptMetaFiles: readonly string[],
		readonly warnings: readonly Diagnostic[]
	) {}

	get files(): string[] {
		return [
			...this.folderMeta.flatMap(({ files }) => files),
			...this.scriptMetaFiles,
		];
	}

	runContextOf(source: string): unknown {
		return this.runContexts.get(source);
	}
}

interface FileMetaSource {
	readonly entry: RoutedFile["entry"];
	readonly isScript: boolean;
	readonly scriptSuffix: RojoScriptSuffix | undefined;
	readonly fromFolder?: {
		readonly metaFile: string;
		readonly runContext: unknown;
	};
	readonly siblings: readonly string[];
}

export class MetaReader {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async read(
		placement: Placement
	): Promise<Result<PlacementMeta, Diagnostic[]>> {
		const folderMetas = this.metasThatAreFolders(placement);
		if (folderMetas.length > 0) return err(folderMetas);
		const folders = await this.readFolderMetas(placement);
		if (folders.isErr())
			return err([
				...folders.error,
				...(await this.errorsOfFileMetas(placement)),
			]);
		const folderMeta = folders.value.metas;

		const sources = this.fileMetaSources(placement, folderMeta);
		const siblings = [
			...new Set(sources.flatMap(({ siblings }) => siblings)),
		];
		const parsed = new Map(
			await Promise.all(
				siblings.map(
					async (file) => [file, await this.readMeta(file)] as const
				)
			)
		);

		const problems = new DiagnosticCollector();
		for (const meta of parsed.values())
			if (meta.isErr()) problems.add(meta.error);
		this.checkClassNames(placement, folderMeta, problems);
		const runContexts = new Map<string, unknown>();
		const claimed = new Set<string>();
		for (const {
			entry,
			isScript,
			scriptSuffix,
			fromFolder,
			siblings,
		} of sources) {
			if (!isScript) continue;
			let set: { metaFile: string; runContext: unknown } | undefined =
				fromFolder;
			const [first] = siblings;
			if (!set && first !== undefined && !claimed.has(first)) {
				claimed.add(first);
				const read = siblings.flatMap((file) => {
					const meta = parsed.get(file);
					return meta?.isOk()
						? [{ file, fields: meta.value.fields }]
						: [];
				});
				const setting = read.find(
					({ fields }) => fields.properties?.RunContext !== undefined
				);
				set =
					read.length > 0
						? {
								metaFile: (setting ?? read[0]).file,
								runContext:
									setting?.fields.properties?.RunContext,
							}
						: undefined;
			}
			if (!set) continue;
			runContexts.set(entry.source, set.runContext);
			if (scriptSuffix === undefined && set.runContext !== undefined)
				problems.error(
					"meta.runContextOnModule",
					{ resource: set.metaFile },
					`sets a RunContext, but ${path.basename(entry.source)} is a ModuleScript, which has none. Name the script .server or .client, or remove RunContext.`
				);
		}
		if (problems.hasErrors) return err([...problems.diagnostics]);
		const typos = [
			...folders.value.typos,
			...[...parsed.values()].flatMap((meta) => meta.unwrap().typos),
		];
		return ok(
			new PlacementMeta(
				folderMeta,
				runContexts,
				siblings,
				uniqueDiagnostics(typos)
			)
		);
	}

	// Rojo reads the meta file beside a script or in a folder even when it is
	// a folder.
	private metasThatAreFolders(placement: Placement): Diagnostic[] {
		const candidates = new Map<string, Set<string>>();
		const names = (dir: string) =>
			candidates.get(dir) ??
			candidates
				.set(
					dir,
					new Set([RojoFile.INIT_META, RojoFile.INIT_META_JSONC])
				)
				.get(dir)!;
		for (const { entry } of placement.files) {
			const dir = path.join(
				entry.sourcePath,
				path.dirname(entry.relativePath)
			);
			for (const name of entry.file.metaFiles) names(dir).add(name);
		}
		return [...candidates].flatMap(([dir, metaNames]) => {
			const listing = placement.listing(path.normalize(dir));
			return [...metaNames].flatMap((name) => {
				const type = listing.get(name);
				return type !== undefined && isDirectoryType(type)
					? [
							errorDiagnostic(
								"meta.unreadable",
								{ resource: path.join(dir, name) },
								"the meta file could not be read: it is a folder."
							),
						]
					: [];
			});
		});
	}

	private async errorsOfFileMetas(
		placement: Placement
	): Promise<Diagnostic[]> {
		const files = new Set(
			this.fileMetaSources(placement, []).flatMap(
				({ siblings }) => siblings
			)
		);
		const read = await Promise.all(
			[...files].map((file) => this.readMeta(file))
		);
		return read.flatMap((meta) => (meta.isErr() ? meta.error : []));
	}

	private checkClassNames(
		placement: Placement,
		folderMeta: readonly FolderMeta[],
		problems: DiagnosticCollector
	): void {
		const initFolders = new Set(
			placement.files.flatMap(({ init }) =>
				init ? [init.becomes, init.sitsIn] : []
			)
		);
		for (const meta of folderMeta)
			if (
				meta.fields.className !== undefined &&
				initFolders.has(meta.folder)
			)
				problems.error(
					"meta.classNameOnScript",
					{ resource: meta.file },
					`sets a className, but its folder holds an init script, which decides the class. Remove className, or rename the script to change its class.`
				);
	}

	private async readFolderMetas(
		placement: Placement
	): Promise<
		Result<
			{ metas: FolderMeta[]; typos: readonly Diagnostic[] },
			Diagnostic[]
		>
	> {
		const candidates = placement.metaFiles.filter(({ relativePath }) =>
			RojoFile.isInitMeta(path.posix.basename(relativePath))
		);
		const parsed = await Promise.all(
			candidates.map(({ file }) => this.readMeta(file))
		);
		const problems = new DiagnosticCollector();
		const folderMeta: FolderMeta[] = [];
		candidates.forEach(({ sourcePath, relativePath, file }, index) => {
			const meta = parsed[index];
			if (meta.isErr()) {
				problems.add(meta.error);
				return;
			}
			const dir = dirnamePosixOrEmpty(toPosix(relativePath));
			const beside = folderMeta.findIndex(
				(other) => other.sourcePath === sourcePath && other.dir === dir
			);
			if (beside === -1)
				folderMeta.push(
					new FolderMeta(file, sourcePath, dir, meta.value.fields)
				);
			else {
				const existing = folderMeta[beside];
				folderMeta[beside] = new FolderMeta(
					file,
					sourcePath,
					dir,
					RojoMeta.merged(existing.fields, meta.value.fields),
					existing.files
				);
			}
		});
		return problems.hasErrors
			? err([...problems.diagnostics])
			: ok({
					metas: folderMeta,
					typos: parsed.flatMap((meta) => meta.unwrap().typos),
				});
	}

	private fileMetaSources(
		placement: Placement,
		folderMeta: readonly FolderMeta[]
	): FileMetaSource[] {
		const metaFiles = new Set(placement.metaFiles.map(({ file }) => file));
		return placement.files.flatMap((file): FileMetaSource[] => {
			const { entry, init } = file;
			const { kind, scriptSuffix } = placement.readingOf(file);
			const isScript = kind === "script";
			for (const dir of isScript && init
				? [init.becomes, init.sitsIn]
				: []) {
				const meta = folderMeta.find(({ folder }) => folder === dir);
				if (meta?.fields.properties?.RunContext !== undefined)
					return [
						{
							entry,
							isScript,
							scriptSuffix,
							fromFolder: {
								metaFile: meta.file,
								runContext: meta.fields.properties.RunContext,
							},
							siblings: [],
						},
					];
			}
			const folder = path.join(
				entry.sourcePath,
				path.dirname(entry.relativePath)
			);
			const siblings = entry.file.metaFiles
				.map((name) => path.join(folder, name))
				.filter(
					(candidate) =>
						metaFiles.has(candidate) &&
						!folderMeta.some((meta) =>
							meta.files.includes(candidate)
						)
				);
			return [{ entry, isScript, scriptSuffix, siblings }];
		});
	}

	private async readMeta(
		file: string
	): Promise<Result<ParsedMeta, Diagnostic[]>> {
		// A pipe or socket never ends a read, and Rojo skips it as no meta.
		if (
			(await this.fileSystemService.exists(file)) &&
			!(await this.fileSystemService.isFile(file))
		)
			return RojoMeta.parse("{}", file);
		const text = await tryWithAsync(() =>
			this.fileSystemService.readFile(file)
		);
		if (text.isErr()) {
			return err([
				errorDiagnostic(
					"meta.unreadable",
					{ resource: file },
					isMissingPath(text.error)
						? "the meta file was removed while the write ran."
						: `the meta file could not be read: ${failureReason(text.error)}.`
				),
			]);
		}
		return RojoMeta.parse(text.value, file);
	}
}
