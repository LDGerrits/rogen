import path from "path";
import { Disposable } from "../../base/disposable.js";
import { isInside, samePath, shownFrom, toPosix } from "../../base/path.js";
import { Result, err, ok } from "../../base/result.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

import { ConfigFormatter } from "./config-formatter.js";
import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import { ConfigDiscovery, notFound } from "./config-discovery.js";
import {
	DEFAULT_PROJECT,
	configStem,
	isConfigFileName,
	isProjectFileConfig,
	projectStem,
} from "./config.js";
import { ConfigLoader } from "./config-loader.js";
import {
	ConfigEntry,
	ConfigFileCheck,
	ConfigFolderCheck,
	ReloadableSelection,
	ConfigService,
	ConfigCover,
	CoveredTargets,
	validFile,
} from "./config-service.js";
import { CoreConfigSelection, PickedFolder } from "./core-config-selection.js";
import { DefaultFolder } from "./default-folder.js";
import { ManagedConfig } from "./managed-config.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { ConfigChecks } from "./config-checks.js";
import { rojoPathTarget } from "../rojo/rojo-project.js";

export class CoreConfigService implements ConfigService {
	declare readonly _serviceBrand: undefined;

	private readonly discovery: ConfigDiscovery;
	private readonly loader: ConfigLoader;
	private readonly formatter: ConfigFormatter;

	constructor(
		private readonly checks: ConfigChecks,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.discovery = instantiationService.createInstance(
			ConfigDiscovery,
			checks.folder
		);
		this.loader = instantiationService.createInstance(
			ConfigLoader,
			checks.file
		);
		this.formatter = instantiationService.createInstance(ConfigFormatter);
	}

	format(file: string): Promise<Result<boolean, Diagnostic[]>> {
		return this.formatter.format(file);
	}

	select(
		refs: readonly string[]
	): Promise<Result<ReloadableSelection, Error>> {
		return this.open(refs);
	}

	async selectForRojo(
		refs: readonly string[]
	): Promise<Result<ReloadableSelection, Error>> {
		return this.open(refs, true);
	}

	private async open(
		refs: readonly string[],
		withWriters = false
	): Promise<Result<ReloadableSelection, Error>> {
		const { discovery } = this;
		const discovered = await discovery.discover(refs);
		if (discovered.isErr()) return err(discovered.error);

		const { home: directory, files, noneNamed, notes } = discovered.value;
		const writers: string[] = [];
		if (withWriters)
			for (const file of files.filter(isProjectFileConfig))
				for (const writer of await discovery.writersNestedIn(file))
					if (!files.includes(writer) && !writers.includes(writer))
						writers.push(writer);
		return ok(
			await this.selectionOf(
				[...files, ...writers],
				directory,
				noneNamed
					? new DefaultFolder(
							directory,
							discovery,
							files.some(isProjectFileConfig)
								? "adopting"
								: "configured"
						)
					: undefined,
				notes,
				writers
			)
		);
	}

	private async instanceTiers(): Promise<Result<string[][], Error>> {
		const here = await this.select([]);
		const { cwd } = this.environmentService;
		let near: string[];
		if (here.isOk())
			near = [
				...new Set([
					...here.value.entries.map(({ file }) => file),
					...(await this.discovery.list(cwd)),
				]),
			];
		else if (
			(await this.discovery.defaultConfigs(cwd)).length > 0 ||
			(await this.discovery.defaultFolderIn(cwd)) !== undefined ||
			(await this.discovery.staleConfigsIn(cwd)).length > 0
		)
			return here;
		else near = await this.discovery.nearestConfigs(cwd);
		const around = await this.discovery.configsAround(
			near.length > 0 ? path.dirname(near[0]) : cwd,
			near.length > 0
		);
		const tiers = [near, around].filter((tier) => tier.length > 0);
		return tiers.length > 0 ? ok(tiers) : here.map(() => []);
	}

	async selectHere(): Promise<ReloadableSelection> {
		const directory = this.environmentService.cwd;
		return this.selectionOf(
			await this.discovery.list(directory),
			directory,
			{
				directory,
				list: () => this.discovery.list(directory),
				holds: isConfigFileName,
			}
		);
	}

	private async selectionOf(
		files: readonly string[],
		directory: string,
		folder: PickedFolder | undefined,
		notes?: readonly string[],
		nestedWriters: readonly string[] = []
	): Promise<ReloadableSelection> {
		const opened = await Promise.all(
			files.map((file) => ManagedConfig.open(file, this.loader))
		);
		return new CoreConfigSelection(
			opened,
			this.loader,
			directory,
			folder,
			notes,
			new Set(nestedWriters)
		);
	}

	selectCovering(
		targets: readonly (string | undefined)[],
		namedScopePaths = false
	): Promise<Result<CoveredTargets, Error>> {
		return this.discovery.whileLookingUp(() =>
			this.cover(targets, namedScopePaths)
		);
	}

	private async cover(
		targets: readonly (string | undefined)[],
		namedScopePaths: boolean
	): Promise<Result<CoveredTargets, Error>> {
		const selections = new Map<string, ReloadableSelection>();
		const found = new Map<string, { indexes: number[]; whole: boolean }>();
		const uncovered: number[] = [];
		const coversAt = new Map<number, ConfigCover[]>();
		for (const [index, target] of targets.entries())
			if (target !== undefined)
				coversAt.set(index, await this.coversOf(target));
		const isNamed = (index: number) =>
			coversAt.get(index)?.some(({ whole }) => whole) ?? false;
		const scoped = targets.some(
			(target, index) =>
				target === undefined || (namedScopePaths && !isNamed(index))
		);
		const named = scoped
			? [...coversAt.values()]
					.flat()
					.filter(({ whole }) => whole)
					.map(({ file }) => ({ file, whole: false }))
			: [];
		let instances: string[] | undefined;
		const tierOf = new Map<string, number>();
		for (const [index, target] of targets.entries()) {
			if (namedScopePaths && scoped && isNamed(index)) continue;
			let covers: ConfigCover[];
			if (named.length > 0 && (namedScopePaths || target === undefined))
				covers = named;
			else if (target === undefined) {
				if (!instances) {
					const tiers = await this.instanceTiers();
					if (tiers.isErr()) return tiers;
					instances = tiers.value.flat();
					for (const [tier, files] of tiers.value.entries())
						for (const file of files) tierOf.set(file, tier);
				}
				covers = instances.map((file) => ({ file, whole: false }));
			} else covers = coversAt.get(index)!;
			if (covers.length === 0) {
				uncovered.push(index);
				continue;
			}
			for (const cover of covers) {
				if (!selections.has(cover.file)) {
					const selection = await this.select([cover.file]);
					if (selection.isErr()) return selection;
					selections.set(cover.file, selection.value);
				}
				const group = found.get(cover.file) ?? {
					indexes: [],
					whole: false,
				};
				found.set(cover.file, {
					indexes: [...group.indexes, index],
					whole: group.whole || cover.whole,
				});
			}
		}
		return ok({
			groups: [...found].map(([file, { indexes, whole }]) => ({
				selection: selections.get(file)!,
				indexes,
				whole,
			})),
			uncovered,
			named: named.length > 0,
			tierOf,
		});
	}

	configsHere(): Promise<string[]> {
		return this.configsIn(this.environmentService.cwd);
	}

	configsIn(folder: string): Promise<string[]> {
		return this.discovery.list(folder);
	}

	defaultFolderHere(): Promise<Error | undefined> {
		return this.discovery.defaultFolderIn(this.environmentService.cwd);
	}

	plainProjectsHere(): Promise<string[]> {
		return this.discovery.plainProjects(this.environmentService.cwd);
	}

	async resolveNames(
		args: readonly string[]
	): Promise<Result<string[], Error>> {
		const { cwd } = this.environmentService;
		const resolved: string[] = [];
		for (const arg of args) {
			if (await this.isPath(path.resolve(cwd, arg))) {
				resolved.push(arg);
				continue;
			}
			const file = await this.discovery.fileNamedHere(arg);
			if (file.isErr()) return file;
			if (file.value === undefined && isConfigFileName(arg))
				return err(notFound(arg));
			resolved.push(file.value ?? arg);
		}
		return ok(resolved);
	}

	async referenceTo(file: string, folder: string): Promise<string> {
		const base = path.basename(file);
		if (base.startsWith(`${DEFAULT_PROJECT}.`))
			return toPosix(path.relative(folder, path.dirname(file)));
		const stem = configStem(base) ?? projectStem(base);
		const fileRef = shownFrom(folder, file);
		return samePath(path.dirname(file), folder) &&
			!(await this.isPath(path.join(folder, stem))) &&
			(await this.discovery.stemReads(folder, stem, file))
			? stem
			: fileRef;
	}

	private async isPath(target: string): Promise<boolean> {
		if (!(await this.fileSystemService.exists(target))) return false;
		if (!(await this.fileSystemService.isDirectory(target))) return true;
		return (
			(await this.discovery.defaultConfigs(target)).length > 0 ||
			(await this.discovery.adoptable(target)) !== undefined
		);
	}

	async firstNotConfig(refs: readonly string[]): Promise<string | undefined> {
		for (const ref of refs)
			if (!(await this.discovery.namesConfig(ref))) return ref;
		return undefined;
	}

	async coversOf(target: string): Promise<ConfigCover[]> {
		const cover = await this.defaultCover(target);
		if (
			cover &&
			(cover.whole ||
				(await this.reads(cover.file, target, true)) !== false)
		)
			return [cover];
		const named = await this.namedCovers(target);
		if (named.length > 0) return named;
		const { readers, unreadable } = await this.readersBeside(target);
		const files =
			readers.length > 0 ? readers : cover ? [cover.file] : unreadable;
		return files.map((file) => ({ file, whole: false }));
	}

	private async defaultCover(
		target: string
	): Promise<ConfigCover | undefined> {
		const cover = await this.discovery.coverOf(target);
		if (!cover) return cover;
		if (cover.whole)
			return isProjectFileConfig(target)
				? ((await this.configAbove(target)) ?? cover)
				: cover;
		if (!isProjectFileConfig(cover.file)) return cover;
		return (await this.configAbove(cover.file)) ?? cover;
	}

	async readersOf(target: string): Promise<string[]> {
		const { readers, unreadable } = await this.readersBeside(target);
		return readers.length > 0 ? readers : unreadable;
	}

	private async readersBeside(
		target: string
	): Promise<{ readers: string[]; unreadable: string[] }> {
		const readers: string[] = [];
		const unreadable: string[] = [];
		for (const file of await this.discovery.configsAround(target)) {
			const reads = await this.reads(file, target);
			if (reads) readers.push(file);
			else if (reads === undefined) unreadable.push(file);
		}
		return { readers: await this.uncompiledFirst(readers), unreadable };
	}

	private async namedCovers(target: string): Promise<ConfigCover[]> {
		const files: string[] = [];
		for (const file of await this.discovery.namedConfigsAbove(target))
			if ((await this.reads(file, target)) !== false) files.push(file);
		return (await this.uncompiledFirst(files)).map((file) => ({
			file,
			whole: false,
		}));
	}

	/**
	 * A config that compiles, such as a Darklua `dist`, reads the same sources
	 * as the one that doesn't, and warns until its compiler has run.
	 */
	private async uncompiledFirst(files: string[]): Promise<string[]> {
		const compiles = await Promise.all(
			files.map(
				async (file) =>
					validFile(await this.read(file))?.config.compiledPath !==
					undefined
			)
		);
		const plain = files.filter((_, index) => !compiles[index]);
		return plain.length > 0 ? plain : files;
	}

	/**
	 * Undefined for a config whose source paths can't be read. With `orNone`,
	 * a config with no source paths reads through its tree alone.
	 */
	private async reads(
		file: string,
		target: string,
		orNone = false
	): Promise<boolean | undefined> {
		const entry = await this.read(file);
		const config = entry.status === "valid" ? entry.config : undefined;
		const sourcePaths =
			entry.status === "valid"
				? entry.config.sourcePaths
				: entry.sourcePaths;
		if (!sourcePaths) return undefined;
		if (orNone && sourcePaths.length === 0) return true;
		const holds = (folder: string) =>
			samePath(target, folder) || isInside(target, folder);
		return (
			(await this.covers(sourcePaths, target)) ||
			(config?.compiledPath !== undefined &&
				holds(config.compiledPath)) ||
			(config?.project
				.mountedPaths()
				.some(({ path: mounted }) =>
					holds(
						path.resolve(config.projectDir, rojoPathTarget(mounted))
					)
				) ??
				false)
		);
	}

	private async covers(
		sourcePaths: readonly string[],
		target: string
	): Promise<boolean> {
		const isFolder = await this.isFolder(target);
		const folder = isFolder ? target : path.dirname(target);
		return (
			coversFolder(sourcePaths, folder) ||
			(isFolder &&
				sourcePaths.some((sourcePath) => isInside(sourcePath, folder)))
		);
	}

	private async configAbove(
		projectFile: string
	): Promise<ConfigCover | undefined> {
		const folder = path.dirname(projectFile);
		let directory = folder;
		for (;;) {
			const parent = path.dirname(directory);
			if (parent === directory) return undefined;
			const above = await this.discovery.coverOf(parent);
			if (!above) return undefined;
			directory = path.dirname(above.file);
			if (isProjectFileConfig(above.file)) continue;
			const { config } = validFile(await this.read(above.file)) ?? {};
			if (config && coversFolder(config.sourcePaths, folder))
				return above;
		}
	}

	read(file: string): Promise<ConfigEntry> {
		return this.discovery.remembered(
			`entry\0${file}`,
			async () => (await ManagedConfig.open(file, this.loader)).entry
		);
	}

	private isFolder(target: string): Promise<boolean> {
		return this.discovery.remembered(`folder\0${target}`, () =>
			this.fileSystemService.isDirectory(target)
		);
	}

	registerFolderCheck(check: ConfigFolderCheck): Disposable {
		return this.checks.registerFolderCheck(check);
	}

	staleConfigsIn(folder: string): Promise<readonly Diagnostic[]> {
		return this.discovery.staleConfigsIn(folder);
	}

	registerFileCheck(check: ConfigFileCheck): Disposable {
		return this.checks.registerFileCheck(check);
	}
}

function coversFolder(sourcePaths: readonly string[], folder: string): boolean {
	return sourcePaths.some(
		(sourcePath) =>
			samePath(folder, sourcePath) || isInside(folder, sourcePath)
	);
}
