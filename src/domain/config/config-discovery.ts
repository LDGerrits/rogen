import path from "path";
import { compareByCodePoint } from "../../base/collections.js";
import { closestMatch, quotedCommand, shellWord } from "../../base/strings.js";
import {
	isInside,
	relativeTo,
	samePath,
	commonAncestor,
	selfAndAncestors,
	toPosix,
} from "../../base/path.js";
import { ignoresPathCase } from "../../base/platform.js";
import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { IoError, ProjectError, UsageError } from "../../base/errors.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import {
	FileType,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { RojoFile } from "../rojo/rojo.js";
import {
	RojoProject,
	isProjectFileName,
	projectFileName,
	rojoPathTarget,
} from "../rojo/rojo-project.js";
import {
	DEFAULT_CONFIG_FILE,
	DEFAULT_PROJECT,
	bothExtensions,
	configStem,
	isConfigFileName,
	isDefaultConfigFileName,
	isProjectFileConfig,
	isSyncbackFileName,
	projectStem,
} from "./config.js";
import { ConfigCover, ConfigFolderCheck } from "./config-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

export interface DiscoveredConfigs {
	readonly home: string;
	readonly files: readonly string[];
	readonly noneNamed: boolean;
	readonly notes: readonly string[];
}

interface NamedConfig {
	readonly file: string;
	readonly note?: string;
}

const configNameOf = (ref: string): string =>
	ref.replace(/(\.rogen(\.jsonc?)?|\.project\.jsonc?)$/, "");

const keepOne = (files: readonly string[]): DiagnosticsError =>
	new DiagnosticsError([bothExtensions(files[0], files[1])]);

const isNamelessConfig = (base: string): boolean =>
	base === ".rogen.json" || base === ".rogen.jsonc";

const isBareName = (ref: string): boolean =>
	ref !== "" && ref !== "." && ref !== ".." && ref === path.basename(ref);

const REPOSITORY_MARKERS = [
	".git",
	"rokit.toml",
	"aftman.toml",
	"foreman.toml",
];

export class ConfigDiscovery {
	private kept: Map<string, Promise<unknown>> | undefined;

	constructor(
		private readonly checks: ReadonlySet<ConfigFolderCheck>,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService
	) {}

	async staleConfigsIn(folder: string): Promise<readonly Diagnostic[]> {
		const found: Diagnostic[] = [];
		for (const check of [...this.checks])
			found.push(...(await check(folder, this.fileSystemService)));
		return found;
	}

	async discover(
		refs: readonly string[]
	): Promise<Result<DiscoveredConfigs, Error>> {
		return refs.length === 0
			? this.discoverHere()
			: this.discoverNamed(refs);
	}

	private async discoverHere(): Promise<Result<DiscoveredConfigs, Error>> {
		const cwd = this.environmentService.cwd;
		const listing = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(cwd)
		);
		if (listing.isErr())
			return err(
				new IoError(
					`Could not look for a config file in ${cwd}: ${listing.error.message}`,
					undefined,
					{ cause: listing.error }
				)
			);
		const file = await this.defaultIn(cwd, undefined);
		if (file.isErr()) return err(file.error);
		return ok({
			home: cwd,
			files: [file.value],
			noneNamed: true,
			notes: [],
		});
	}

	private async discoverNamed(
		refs: readonly string[]
	): Promise<Result<DiscoveredConfigs, Error>> {
		const cwd = this.environmentService.cwd;
		const resolved: NamedConfig[] = [];
		for (const ref of refs) {
			const found = await this.configOf(path.resolve(cwd, ref), ref);
			if (found.isErr()) return err(found.error);
			resolved.push(found.value);
		}

		const files: string[] = [];
		for (const [index, { file }] of resolved.entries()) {
			if (files.includes(file))
				return err(
					new UsageError(
						`"${refs[index]}" was named more than once.`,
						"Name each config once."
					)
				);
			files.push(file);
		}
		return ok({
			home: cwd,
			files,
			noneNamed: false,
			notes: resolved.flatMap(({ note }) => note ?? []),
		});
	}

	private async configOf(
		target: string,
		ref: string
	): Promise<Result<NamedConfig, Error>> {
		const base = path.basename(target);
		if (await this.fileSystemService.isDirectory(target))
			return this.folderRef(target, ref);
		if (isProjectFileConfig(target))
			return this.projectFileRef(target, base, ref);
		if (await this.fileSystemService.exists(target))
			return this.configFileRef(target, base, ref);
		if (!isBareName(ref)) return err(await this.notFound(ref));
		const file = await this.fileNamed(this.environmentService.cwd, ref);
		if (file.isErr()) return err(file.error);
		return file.value
			? ok({ file: file.value })
			: err(await this.notFound(ref));
	}

	async notFound(ref: string): Promise<ProjectError> {
		const names = (await this.list(this.environmentService.cwd))
			.map((file) => configStem(file)!)
			.filter((name) => name !== DEFAULT_PROJECT);
		const close = closestMatch(configNameOf(ref), names);
		const example = close ?? names[0] ?? "dist";
		return new ProjectError(
			`"${ref}" not found.`,
			`${close === undefined ? "" : `Did you mean "${close}"? `}Name a folder with a ${DEFAULT_CONFIG_FILE}, a name such as ${example} for ${example}.rogen.json, a .rogen.json file, or a *.project.json path.`
		);
	}

	private async folderRef(
		target: string,
		ref: string
	): Promise<Result<NamedConfig, Error>> {
		const folder = (await this.defaultIn(target, ref)).map((file) => ({
			file,
		}));
		if (!isBareName(ref)) return folder;
		const file = await this.fileNamed(this.environmentService.cwd, ref);
		if (file.isErr() || !file.value) return folder;
		if (folder.isErr()) return ok({ file: file.value });
		const name = path.basename(file.value);
		return ok({
			...folder.value,
			note: `"${ref}" is a folder with a default config and also ${name}: using the folder. To use the file, name it: ${name}.`,
		});
	}

	private async projectFileRef(
		target: string,
		base: string,
		ref: string
	): Promise<Result<NamedConfig, Error>> {
		const folder = path.dirname(target);
		const config = await this.configBeside(folder, projectStem(base));
		if (config.isErr()) return err(config.error);
		if (config.value) return ok({ file: config.value });
		return (await this.fileSystemService.isFile(target))
			? ok({ file: target })
			: err(await this.notFound(ref));
	}

	private async configFileRef(
		target: string,
		base: string,
		ref: string
	): Promise<Result<NamedConfig, Error>> {
		if (!isConfigFileName(base)) {
			const stale = isNamelessConfig(base)
				? await this.staleConfigsIn(path.dirname(target))
				: [];
			if (stale.length > 0) return err(new DiagnosticsError(stale));
			return err(
				new ProjectError(
					isNamelessConfig(base)
						? `"${ref}" has no name before .rogen.json, so it is no config.`
						: `"${ref}" is not a folder with a ${DEFAULT_CONFIG_FILE}, a .rogen.json file, nor a *.project.json path.`,
					isNamelessConfig(base)
						? "A config is named <name>.rogen.json, such as lobby.rogen.json."
						: undefined
				)
			);
		}
		const folder = path.dirname(target);
		const beside = await this.configBeside(folder, configStem(base)!);
		if (beside.isErr()) return err(beside.error);
		return ok({ file: target });
	}

	private async configBeside(
		folder: string,
		stem: string
	): Promise<Result<string | undefined, Error>> {
		const present: string[] = [];
		for (const extension of ["json", "jsonc"]) {
			const file = path.join(folder, `${stem}.rogen.${extension}`);
			if (await this.fileSystemService.isFile(file)) present.push(file);
		}
		return present.length > 1 ? err(keepOne(present)) : ok(present[0]);
	}

	async fileNamedHere(
		ref: string
	): Promise<Result<string | undefined, Error>> {
		return isBareName(ref)
			? this.fileNamed(this.environmentService.cwd, ref)
			: ok(undefined);
	}

	async stemReads(
		folder: string,
		stem: string,
		file: string
	): Promise<boolean> {
		const named = isConfigFileName(file)
			? await this.configBeside(folder, stem)
			: await this.fileNamed(folder, stem);
		return (
			named.isOk() &&
			(named.value === undefined || samePath(named.value, file))
		);
	}

	async namesConfig(ref: string): Promise<boolean> {
		const target = path.resolve(this.environmentService.cwd, ref);
		const isDirectory = await this.fileSystemService.isDirectory(target);
		if (isDirectory && (await this.defaultConfigs(target)).length > 0)
			return true;
		if (isDirectory && (await this.adoptable(target)) !== undefined)
			return true;
		if (
			!isDirectory &&
			(isConfigFileName(target) || isProjectFileConfig(target))
		)
			return true;
		if (
			!isBareName(ref) ||
			(!isDirectory && (await this.fileSystemService.exists(target)))
		)
			return false;
		const file = await this.fileNamed(this.environmentService.cwd, ref);
		return file.isErr() || file.value !== undefined;
	}

	private async fileNamed(
		folder: string,
		name: string
	): Promise<Result<string | undefined, Error>> {
		const config = await this.configBeside(folder, name);
		if (config.isErr() || config.value) return config;
		for (const suffix of ["", "c"]) {
			const file = path.join(folder, `${projectFileName(name)}${suffix}`);
			if (await this.fileSystemService.isFile(file)) return ok(file);
		}
		return ok(undefined);
	}

	private async defaultIn(
		directory: string,
		named: string | undefined
	): Promise<Result<string, Error>> {
		const configs = await this.defaultConfigs(directory);
		if (configs.length > 1) return err(keepOne(configs));
		if (configs.length === 1) return ok(configs[0]);
		const stale = await this.staleConfigsIn(directory);
		if (stale.length > 0) return err(new DiagnosticsError(stale));
		const adopted = await this.adoptable(directory);
		if (adopted) return ok(adopted);
		return err(await this.noDefault(directory, named));
	}

	private async noDefault(
		directory: string,
		named: string | undefined
	): Promise<ProjectError> {
		const others = (await this.list(directory)).map((file) =>
			path.basename(file)
		);
		const where = named === undefined ? "this folder" : `"${named}"`;
		const holds =
			others.length > 0 ? ` It holds ${others.join(", ")}.` : "";
		const above =
			others.length === 0 ? await this.coverOf(directory) : undefined;
		const places =
			others.length === 0 && !above
				? await this.nearestConfigs(directory)
				: [];
		const below =
			others.length === 0 && !above && places.length === 0
				? await this.configFoldersBelow(directory)
				: [];
		const folderOf = (folder: string) =>
			`"${toPosix(relativeTo(this.environmentService.cwd, folder))}"`;
		return new ProjectError(
			`No ${DEFAULT_CONFIG_FILE} or ${DEFAULT_PROJECT}.project.json in ${where}.${holds}`,
			others.length > 0
				? named === undefined
					? this.nameOneOf(await this.list(directory))
					: "Name one of them."
				: above
					? `A project is in ${folderOf(path.dirname(above.file))}. Run Rogen there, or name that folder.`
					: places.length > 0
						? samePath(
								path.dirname(places[0]),
								this.environmentService.cwd
							)
							? `The folder you are in holds ${places.map((file) => path.basename(file)).join(", ")}. Name one of them.`
							: `The configs nearest above are in ${folderOf(path.dirname(places[0]))}: ${places.map((file) => path.basename(file)).join(", ")}. Run Rogen there, or name one.`
						: below.length > 0
							? `Configs are in ${below.map(folderOf).join(", ")}. Run Rogen there, or name one.`
							: "Run 'rogen init' to create one."
		);
	}

	private nameOneOf(files: readonly string[]): string {
		const { invocation } = this.environmentService;
		const name = configStem(files[0]);
		if (invocation === undefined || invocation.length === 0 || !name)
			return "Name one of them.";
		const [command, ...rest] = invocation;
		const run = ["rogen", command, name, ...rest].map(shellWord).join(" ");
		return files.length === 1
			? `Name it: ${quotedCommand(run)}.`
			: `Name one of them, as in ${quotedCommand(run)}.`;
	}

	async defaultConfigs(directory: string): Promise<string[]> {
		return (await this.list(directory)).filter((file) =>
			isDefaultConfigFileName(path.basename(file))
		);
	}

	async whileLookingUp<T>(run: () => Promise<T>): Promise<T> {
		this.kept = new Map();
		try {
			return await run();
		} finally {
			this.kept = undefined;
		}
	}

	remembered<T>(key: string, compute: () => Promise<T>): Promise<T> {
		if (!this.kept) return compute();
		let value = this.kept.get(key) as Promise<T> | undefined;
		if (!value) this.kept.set(key, (value = compute()));
		return value;
	}

	private listing(
		folder: string
	): Promise<Result<[string, FileType][], Error>> {
		return this.remembered(`listing\0${folder}`, () =>
			tryWithAsync(() => this.fileSystemService.readDirectory(folder))
		);
	}

	list(directory: string): Promise<string[]> {
		return this.remembered(`configs\0${directory}`, () =>
			this.configsListed(directory)
		);
	}

	private async configsListed(directory: string): Promise<string[]> {
		const listing = await this.listing(directory);
		return listing.isErr()
			? []
			: configFileNames(listing.value).map((name) =>
					path.join(directory, name)
				);
	}

	async plainProjects(directory: string): Promise<string[]> {
		const listing = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(directory)
		);
		if (listing.isErr()) return [];
		const written = new Set(
			(await this.list(directory)).map((file) => configStem(file))
		);
		return listing.value
			.filter(
				([name, type]) =>
					isFileType(type) &&
					isProjectFileName(name) &&
					!isSyncbackFileName(name) &&
					!written.has(projectStem(name))
			)
			.map(([name]) => path.join(directory, name))
			.sort();
	}

	adoptable(directory: string): Promise<string | undefined> {
		return this.remembered(`adoptable\0${directory}`, () =>
			this.plainProjectIn(directory)
		);
	}

	private async plainProjectIn(
		directory: string
	): Promise<string | undefined> {
		if (ignoresPathCase && (await this.holdsMisspelledDefault(directory)))
			return undefined;
		for (const name of RojoFile.DEFAULT_PROJECTS) {
			const file = path.join(directory, name);
			if (await this.fileSystemService.isFile(file)) return file;
		}
		return undefined;
	}

	private async holdsMisspelledDefault(directory: string): Promise<boolean> {
		return (await this.list(directory)).some((file) => {
			const name = path.basename(file);
			return (
				!isDefaultConfigFileName(name) &&
				isDefaultConfigFileName(name.toLowerCase())
			);
		});
	}

	async writersNestedIn(projectFile: string): Promise<string[]> {
		const writers: string[] = [];
		const read = new Set<string>();
		const visit = async (file: string): Promise<void> => {
			if (read.has(file)) return;
			read.add(file);
			const text = await tryWithAsync(() =>
				this.fileSystemService.readFile(file)
			);
			const project = text.isOk()
				? RojoProject.parse(text.value)
				: undefined;
			if (!project?.isOk()) return;
			for (const mounted of project.value.mountedPaths()) {
				const target = path.resolve(
					path.dirname(file),
					rojoPathTarget(mounted.path)
				);
				const nested = await this.nestedAt(target);
				if (nested?.kind === "plain") await visit(nested.file);
				else if (nested && !writers.includes(nested.file))
					writers.push(nested.file);
			}
		};
		await visit(projectFile);
		return writers;
	}

	async writerAt(target: string): Promise<string | undefined> {
		const nested = await this.nestedAt(target);
		return nested?.kind === "config" ? nested.file : undefined;
	}

	private async nestedAt(
		target: string
	): Promise<{ kind: "config" | "plain"; file: string } | undefined> {
		if (await this.fileSystemService.isDirectory(target)) {
			const [config] = await this.defaultConfigs(target);
			if (config) return { kind: "config", file: config };
			const plain = await this.adoptable(target);
			return plain ? { kind: "plain", file: plain } : undefined;
		}
		const base = path.basename(target);
		if (!isProjectFileName(base)) return undefined;
		const config = await this.configBeside(
			path.dirname(target),
			projectStem(base)
		);
		if (config.isOk() && config.value)
			return { kind: "config", file: config.value };
		return (await this.fileSystemService.isFile(target))
			? { kind: "plain", file: target }
			: undefined;
	}

	async coverOf(target: string): Promise<ConfigCover | undefined> {
		if (isConfigFileName(path.basename(target)))
			return (await this.fileSystemService.isFile(target))
				? { file: target, whole: true }
				: undefined;
		if (
			isProjectFileConfig(target) &&
			(await this.fileSystemService.isFile(target))
		) {
			const named = await this.projectFileRef(
				target,
				path.basename(target),
				target
			);
			return {
				file: named.isOk() ? named.value.file : target,
				whole: true,
			};
		}
		for (const directory of await this.foldersUp(target)) {
			const [config] = await this.defaultConfigs(directory);
			const file = config ?? (await this.adoptable(directory));
			if (file) return { file, whole: false };
		}
		return undefined;
	}

	async nearestConfigs(start: string): Promise<string[]> {
		for (const directory of await this.foldersUp(start)) {
			if ((await this.defaultConfigs(directory)).length > 1) return [];
			const configs = await this.configsIn(directory);
			if (configs.length > 0) return configs;
		}
		return [];
	}

	private async configsIn(folder: string): Promise<string[]> {
		const configs = await this.list(folder);
		if (configs.length > 0) return configs;
		const plain = await this.adoptable(folder);
		return plain ? [plain] : [];
	}

	private async configFoldersBelow(
		directory: string,
		skip: (folder: string) => boolean = () => false
	): Promise<string[]> {
		const childrenOf = async (folder: string) => {
			const listing = await this.listing(folder);
			return (listing.isOk() ? listing.value : [])
				.filter(
					([name, type]) =>
						isDirectoryType(type) &&
						!name.startsWith(".") &&
						name !== "node_modules"
				)
				.map(([name]) => path.join(folder, name))
				.filter((child) => !skip(child));
		};
		const found: string[] = [];
		const deeper: string[] = [];
		for (const child of await childrenOf(directory))
			if ((await this.configsIn(child)).length > 0) found.push(child);
			else deeper.push(child);
		const below = await Promise.all(deeper.map(childrenOf));
		let budget = 200;
		for (
			let index = 0;
			below.some((children) => index < children.length);
			index++
		)
			for (const children of below) {
				if (index >= children.length) continue;
				if (budget-- <= 0) return found;
				if ((await this.configsIn(children[index])).length > 0)
					found.push(children[index]);
			}
		return found.sort(compareByCodePoint);
	}

	async namedConfigsAbove(target: string): Promise<string[]> {
		const found: string[] = [];
		for (const directory of await this.foldersUp(target))
			found.push(
				...(await this.list(directory)).filter(
					(file) => !isDefaultConfigFileName(path.basename(file))
				)
			);
		return found;
	}

	async configsAround(target: string, fromItsOwn = false): Promise<string[]> {
		const start = (await this.fileSystemService.isDirectory(target))
			? target
			: path.dirname(target);
		return this.remembered(`around\0${start}\0${fromItsOwn}`, () =>
			this.searchAround(start, fromItsOwn)
		);
	}

	private async searchAround(
		start: string,
		fromItsOwn: boolean
	): Promise<string[]> {
		const folders = [...selfAndAncestors(start)];
		const root =
			(await this.repositoryRoot(folders)) ??
			commonAncestor([start, this.environmentService.cwd]);
		const onTheWay = (child: string) =>
			samePath(child, start) || isInside(start, child);
		const last = folders.findIndex((folder) => samePath(folder, root));
		for (const [index, directory] of folders.slice(0, last + 1).entries()) {
			const found: string[] = [];
			for (const folder of await this.configFoldersBelow(
				directory,
				onTheWay
			))
				found.push(...(await this.configsIn(folder)));
			if (
				found.length > 0 ||
				((index > 0 || !fromItsOwn) &&
					(await this.configsIn(directory)).length > 0)
			)
				return found;
		}
		return [];
	}

	private async repositoryRoot(
		folders: readonly string[]
	): Promise<string | undefined> {
		for (const folder of folders)
			for (const marker of REPOSITORY_MARKERS)
				if (
					await this.remembered(`exists\0${folder}\0${marker}`, () =>
						this.fileSystemService.exists(path.join(folder, marker))
					)
				)
					return folder;
		return undefined;
	}

	private async foldersUp(target: string): Promise<string[]> {
		const start = (await this.fileSystemService.isDirectory(target))
			? target
			: path.dirname(target);
		return [...selfAndAncestors(start)];
	}
}

function configFileNames(entries: readonly [string, FileType][]): string[] {
	return entries
		.filter(([name, type]) => isFileType(type) && isConfigFileName(name))
		.map(([name]) => name)
		.sort();
}
