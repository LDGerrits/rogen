import path from "path";
import { escapedGlobPrefix, withGlobBody } from "../../base/glob.js";
import { stringifyJson } from "../../base/json.js";
import { parse } from "../../base/jsonc.js";
import { containsPosix, outermostDirs, toPosix } from "../../base/path.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { joinedBriefly, joinedWithAnd, plural } from "../../base/strings.js";
import {
	Diagnostic,
	errorDiagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileReader,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import {
	RogenConfig,
	configFileName,
	isConfigFileName,
} from "../config/config.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { isSupportedService } from "../roblox/supported-services.js";
import { SyncRules } from "../rojo/sync-rules.js";
import {
	MigratedConfig,
	MigratedProject,
	PlannedMove,
	ProjectMigration,
} from "../init/project-migration.js";
import { LegacyConfig } from "./legacy-config.js";
import {
	LegacyInitFolder,
	MOUNT_ADVICE,
	contentsOf,
	foldersInPaths,
	withRoute,
} from "./legacy-init-folder.js";
import { LayoutSettings, LegacyKeywords } from "./legacy-keywords.js";
import { LegacyMode, LegacySettings } from "./legacy-settings.js";
import {
	InnerFolder,
	LegacyMarker,
	LegacySourceTree,
	Remedy,
} from "./legacy-source-tree.js";

type Fields = Readonly<Record<string, unknown>>;

const SET_ASIDE = ".v1";

const MIGRATION_PAGE = LegacyConfig.MIGRATION_URL;

const LISTED_SHOWN = 5;

const ALWAYS_ROUTED = ["server", "client", "shared"];

const TOOL_MADE = [
	"sourcemap.json",
	"Packages",
	"ServerPackages",
	"DevPackages",
	"roblox_packages",
	"roblox_server_packages",
];

const isObject = (value: unknown): value is Fields =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const posix = (file: string) => file.split(path.sep).join("/");

const strings = (value: unknown): string[] =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];

interface FoundConfig {
	readonly file: string;
	readonly settings: LegacySettings;
	readonly project: Fields;
	readonly projectFrom: string;
	readonly modes: readonly LegacyMode[];
}

export class LegacyMigration implements ProjectMigration {
	async find(
		folder: string,
		files: FileReader
	): Promise<Result<MigratedProject | undefined, Diagnostic[]>> {
		const found: FoundConfig[] = [];
		const errors: Diagnostic[] = [];
		const listing = await tryWithAsync(() => files.readDirectory(folder));
		const entries = listing.unwrapOr([]);
		const names = new Set(entries.map(([name]) => name));
		for (const file of entries
			.filter(
				([name, type]) =>
					isFileType(type) && LegacyConfig.FILE_NAME.test(name)
			)
			.map(([name]) => name)
			.sort((a, b) => a.localeCompare(b))) {
			const read = await LegacyMigration.read(folder, file, files, names);
			if (read.isErr()) errors.push(read.error);
			else if (read.value) found.push(read.value);
		}
		if (errors.length > 0) return err(errors);
		if (found.length === 0) {
			const unfinished = await LegacyMigration.unfinished(
				folder,
				files,
				names
			);
			return unfinished ? err([unfinished]) : ok(undefined);
		}
		return ok(await new Migration(folder, files, found).run());
	}

	private static async unfinished(
		folder: string,
		files: FileReader,
		names: ReadonlySet<string>
	): Promise<Diagnostic | undefined> {
		const configs = [...names].filter(isConfigFileName);
		const empty: string[] = [];
		for (const config of configs) {
			const text = await tryWithAsync(() =>
				files.readFile(path.join(folder, config))
			);
			if (text.isOk() && text.value.trim() === "") empty.push(config);
		}
		if (empty.length < configs.length) return undefined;
		const setAside = [...names].sort().find((name) => {
			const original = name.slice(0, -SET_ASIDE.length);
			return (
				name.endsWith(SET_ASIDE) &&
				LegacyConfig.FILE_NAME.test(original) &&
				(!names.has(original) || empty.includes(original))
			);
		});
		if (setAside === undefined) return undefined;
		const original = setAside.slice(0, -SET_ASIDE.length);
		const stopped = "which a migration that stopped early leaves";
		const list = joinedWithAnd(empty);
		return errorDiagnostic(
			"legacy.migrationUnfinished",
			{ resource: path.join(folder, setAside) },
			empty.length === 0
				? `${setAside} is here with no v2 config beside it, ${stopped}. Move it back to ${original} and run 'rogen init' again to finish it.`
				: `${list} ${empty.length === 1 ? "is" : "are"} empty, and ${setAside} is here, ${stopped}. Remove ${list}, move ${setAside} back to ${original}, and run 'rogen init' again to finish it.`
		);
	}

	private static async read(
		folder: string,
		file: string,
		files: FileReader,
		names: ReadonlySet<string>
	): Promise<Result<FoundConfig | undefined, Diagnostic>> {
		const text = await tryWithAsync(() =>
			files.readFile(path.join(folder, file))
		);
		if (text.isErr()) return ok(undefined);
		const value = parse(text.value);
		if (value.isErr() || !LegacyConfig.detects(value.value))
			return ok(undefined);
		const settings = new LegacySettings(value.value as Fields);
		const project = await LegacyMigration.projectOf(
			folder,
			file,
			settings,
			files
		);
		if (project.isErr()) return err(project.error);
		const exists = (name: string) => files.exists(path.join(folder, name));
		if (names.has(`${file}${SET_ASIDE}`))
			return err(
				errorDiagnostic(
					"legacy.setAsideTaken",
					{ resource: path.join(folder, file) },
					`${file}${SET_ASIDE} is already here, and init never overwrites it. Move or remove ${file}${SET_ASIDE}, then run 'rogen init' again.`
				)
			);
		const typeScript = await exists("tsconfig.json");
		const darklua =
			(await exists(".darklua.json")) || (await exists(".darklua.json5"));
		const modes = settings.modes.filter(({ name }) =>
			name === "luau"
				? !typeScript
				: name === "ts"
					? typeScript
					: name === "darklua"
						? darklua
						: true
		);
		return ok({
			file,
			settings,
			project: project.value,
			projectFrom:
				typeof settings.project === "string"
					? settings.project
					: settings.project
						? "inline"
						: "fallback",
			modes,
		});
	}

	private static async projectOf(
		folder: string,
		file: string,
		settings: LegacySettings,
		files: FileReader
	): Promise<Result<Fields, Diagnostic>> {
		const { project } = settings;
		if (isObject(project)) return ok(project);
		if (typeof project === "string") {
			const text = await tryWithAsync(() =>
				files.readFile(path.resolve(folder, project))
			);
			const value = text.isOk() ? parse(text.value) : undefined;
			return value?.isOk() && isObject(value.value)
				? ok(value.value)
				: err(
						errorDiagnostic(
							"legacy.projectUnreadable",
							{ resource: path.join(folder, file) },
							`its "project" names ${project}, which can't be read as a project file. Fix it, then run 'rogen init' again.`
						)
					);
		}
		return ok(await LegacyMigration.fallbackProject(folder, files));
	}

	private static async fallbackProject(
		folder: string,
		files: FileReader
	): Promise<Fields> {
		const exists = (...parts: string[]) =>
			files.exists(path.join(folder, ...parts));
		const tree: Record<string, Record<string, unknown>> = {};
		const add = (service: string, key: string, node: unknown) => {
			tree[service] = { ...tree[service], [key]: node };
		};
		const typeScript = await exists("tsconfig.json");
		if (typeScript) {
			const modules: Record<string, unknown> = {};
			for (const scope of ["@rbxts", "@flamework", "@rbxts-js"])
				if (await exists("node_modules", scope))
					modules[scope] = { $path: `node_modules/${scope}` };
			add("ReplicatedStorage", "rbxts_include", {
				$path: "include",
				...(Object.keys(modules).length > 0 && {
					node_modules: { $className: "Folder", ...modules },
				}),
			});
		}
		const packages: [string, string, string][] = [];
		if (await exists("wally.toml"))
			packages.push(
				["ReplicatedStorage", "Packages", "Packages"],
				["ServerScriptService", "ServerPackages", "ServerPackages"]
			);
		if (await exists("pesde.toml"))
			packages.push(
				["ReplicatedStorage", "Packages", "roblox_packages"],
				[
					"ServerScriptService",
					"ServerPackages",
					"roblox_server_packages",
				]
			);
		for (const [service, key, folderName] of packages)
			if (await exists(folderName))
				add(service, key, { $path: folderName });
		return {
			name: path.basename(folder) || "roblox-game",
			...(typeScript && {
				globIgnorePaths: ["**/package.json", "**/tsconfig.json"],
			}),
			tree: { $className: "DataModel", ...tree },
		};
	}
}

interface SourceRead {
	readonly found: FoundConfig;
	readonly layout: LayoutSettings;
	readonly aliases: Readonly<Record<string, string>>;
	readonly aliasWarnings: readonly Diagnostic[];
	readonly keywords: LegacyKeywords;
	readonly names: LegacySourceTree["names"];
	readonly initFolders: readonly LegacyInitFolder[];
}

interface KeyedInitFolder {
	readonly at: LegacyInitFolder;
	readonly key: string | undefined;
}

const MARKER_ADVICE: Readonly<Record<LegacyMarker, string>> = {
	structure:
		"v1 kept the names in this folder from routing. v2 has no such marker: a folder's route covers everything inside it, so put an @ marker of the route here, such as @Shared, and delete this file.",
	unwrap: "v1 left out the wrapper folder for this folder. v2 has no such marker: give the folder a route of its own whose target has no wrapper, and delete this file.",
	sync: "v1 mounted this folder as it is. v2 has no such marker: mount the folder with a $path node in the tree, and delete this file.",
};

class Migration {
	private readonly warnings: Diagnostic[] = [];
	private readonly configs: MigratedConfig[] = [];
	private readonly renames = new Map<string, PlannedMove>();
	private readonly folderRenames: PlannedMove[] = [];
	private readonly initFolders: KeyedInitFolder[] = [];

	constructor(
		private readonly folder: string,
		private readonly files: FileReader,
		private readonly found: readonly FoundConfig[]
	) {}

	async run(): Promise<MigratedProject> {
		const reads: SourceRead[] = [];
		for (const config of this.found) reads.push(await this.read(config));
		for (const read of reads) await this.migrate(read, reads);
		await this.keepInitFoldersTogether();
		const from = this.found.map(({ file }) => file);
		const outputs = await this.outputsThere();
		const written = outputs.filter(
			(output) => this.configFor(output) !== undefined
		);
		const [server, serverTarget] = Object.entries(
			this.configs[0].config.routes!
		).find(([key]) => key.toLowerCase() === "server")!;
		return {
			label:
				from.length === 1
					? "a Rogen 1 config"
					: `${from.length} Rogen 1 configs`,
			from,
			configs: this.configs,
			moves: [
				...from.map((file) => ({
					from: file,
					to: `${file}${SET_ASIDE}`,
				})),
				...this.renames.values(),
				...this.folderRenames,
			],
			notes: [
				...this.found.map(Migration.treeNote),
				...(written.length > 0
					? [
							`v1 wrote ${joinedWithAnd(written)}, which init doesn't lift: 'rogen write' writes ${written.length === 1 ? "it" : "them"} now.`,
						]
					: []),
				`The routes send each file where v1 did, such as ${server} files to ${serverTarget}, so requires keep working.`,
				...(this.renames.size > 0
					? [
							`Renames ${plural(this.renames.size, "file")} that v1 routed by a word in the name or by a marker file to v2's @ form, which keeps each instance's name.`,
						]
					: []),
				...(this.folderRenames.length > 0
					? [
							`Renames ${plural(this.folderRenames.length, "folder")} with an init script to v2's @ form, which keeps the files beside the script together.`,
						]
					: []),
			],
			warnings: this.warnings.filter(
				(warning, at) =>
					this.warnings.findIndex(
						(other) =>
							other.code === warning.code &&
							other.resource === warning.resource &&
							other.message === warning.message
					) === at
			),
			edits: [
				"Run 'rogen check' and fix what it reports.",
				`Serve the project and compare Studio's Explorer with your v1 build. When every script sits where it did, delete ${joinedWithAnd(from.map((file) => `${file}${SET_ASIDE}`))}. See ${MIGRATION_PAGE}.`,
			],
		};
	}

	private static configOf(output: string): string {
		return path.posix.join(
			path.posix.dirname(output),
			configFileName(
				path.posix.basename(output).replace(/\.project\.json$/, "")
			)
		);
	}

	private configFor(output: string): MigratedConfig | undefined {
		const fileName = Migration.configOf(output);
		return this.configs.find((config) => config.fileName === fileName);
	}

	private static treeNote({ file, projectFrom }: FoundConfig): string {
		return projectFrom === "inline"
			? `Took the tree from the "project" of ${file}.`
			: projectFrom === "fallback"
				? `Took the tree v1 made for ${file}, which has no "project".`
				: `Took the tree from ${projectFrom}, which the "project" of ${file} names.`;
	}

	private resource(file: string): string {
		return path.join(this.folder, file);
	}

	private get outputs(): string[] {
		return [
			...new Set(
				this.found.flatMap(({ modes }) =>
					modes.map(({ output }) => posix(path.normalize(output)))
				)
			),
		];
	}

	private async outputsThere(): Promise<string[]> {
		const { outputs } = this;
		const there = await Promise.all(
			outputs.map((output) =>
				this.files.exists(path.join(this.folder, output))
			)
		);
		return outputs.filter((_, at) => there[at]);
	}

	private async read(found: FoundConfig): Promise<SourceRead> {
		const { file, settings } = found;
		const layout = settings.layout(
			found.project.emitLegacyScripts !== false
		);
		const aliasWarnings: Diagnostic[] = [];
		const aliases = this.routableAliases(
			file,
			settings.aliases,
			aliasWarnings
		);
		const keywords = new LegacyKeywords(aliases);
		const read = { found, layout, aliases, aliasWarnings, keywords };
		const tree = await this.sourceTree(read, (word) =>
			keywords.keyOf(word)
		);
		const routes = Migration.routesOf(
			Object.keys(aliases),
			(word) => word,
			keywords,
			layout,
			tree.used
		);
		const initFolders = tree.initFolders.map(
			(found) => new LegacyInitFolder(found, routes)
		);
		for (const { folder, key, isSplit } of initFolders)
			if (key !== undefined && isSplit) tree.noteName(key, folder);
		return { ...read, names: tree.names, initFolders };
	}

	private async keepInitFoldersTogether(): Promise<void> {
		const apart = new Map(
			this.initFolders
				.filter(({ at }) => at.isSplit || at.losesNames)
				.map((found) => [found.at.folder, found])
		);
		if (apart.size === 0) return;
		const compiled = this.configs.some(
			({ config }) => config.compiledPath !== undefined
		);
		const absolute = (file: string) => path.resolve(this.folder, file);
		const inPaths = await foldersInPaths(this.files, [...apart.keys()], {
			texts: this.configs.map(({ config }) =>
				stringifyJson({ ...config, routes: undefined })
			),
			dirs: outermostDirs([
				this.folder,
				...this.found.flatMap(({ settings }) =>
					settings.source.map(absolute)
				),
			]),
			skipped: new Set([...TOOL_MADE, ...this.outputs].map(absolute)),
		});
		for (const [folder, { at, key }] of apart) {
			const to = withRoute(folder, `${key}`);
			const agreed = this.initFolders.every(
				(other) => other.at.folder !== folder || other.key === key
			);
			const taken = await this.files.exists(path.join(this.folder, to));
			const renamed =
				at.isSplit &&
				key !== undefined &&
				agreed &&
				!taken &&
				!compiled &&
				at.isLuau &&
				!inPaths.has(folder);
			if (renamed) this.folderRenames.push({ from: folder, to });
			if (!renamed || at.losesNames)
				this.warnings.push(
					at.warning(
						this.resource(renamed ? to : folder),
						key,
						renamed
					)
				);
		}
	}

	private sourceTree(
		{
			found: { settings, project },
			keywords,
			layout,
		}: Pick<SourceRead, "found" | "keywords" | "layout">,
		keyOf: (word: string) => string
	): Promise<LegacySourceTree> {
		const root = toPosix(this.folder);
		const syncRules = SyncRules.following(
			SyncRules.read(
				Array.isArray(project.syncRules) ? project.syncRules : []
			).rules,
			root
		);
		const ignored = [
			...strings(project.globIgnorePaths),
			...settings.globIgnorePaths,
		].map((glob) =>
			withGlobBody(glob, (body) =>
				path.posix.join(escapedGlobPrefix(root), body)
			)
		);
		return new LegacySourceTree(
			this.files,
			this.folder,
			keywords,
			settings.knownTags,
			settings.verbatim,
			keyOf,
			(word) => keywords.targetOf(word, layout),
			(folder) => contentsOf(this.files, folder, syncRules, ignored)
		).scan(settings.source);
	}

	private static keyOf(
		word: string,
		read: SourceRead,
		reads: readonly SourceRead[]
	): string {
		const own = ({ names, keywords }: SourceRead) =>
			Migration.folderSpelling([...names.get(word)!.values()]) ??
			keywords.keyOf(word);
		const sharing = new Set([read]);
		for (const { names } of sharing)
			for (const other of reads)
				if (
					[...names.get(word)!.keys()].some((file) =>
						other.names.get(word)?.has(file)
					)
				)
					sharing.add(other);
		const together = reads.filter((other) => sharing.has(other));
		if (new Set(together.map(own)).size === 1) return own(read);
		const names = new Map(
			together.flatMap((other) => [...other.names.get(word)!])
		);
		return (
			Migration.folderSpelling([...names.values()]) ?? own(together[0])
		);
	}

	private static folderSpelling(
		names: readonly (string | undefined)[]
	): string | undefined {
		const spellings = new Map<string, number>();
		for (const name of names)
			if (name !== undefined)
				spellings.set(name, (spellings.get(name) ?? 0) + 1);
		return [...spellings].sort(([, a], [, b]) => b - a)[0]?.[0];
	}

	private async migrate(
		read: SourceRead,
		reads: readonly SourceRead[]
	): Promise<void> {
		const { found, layout, aliases, keywords } = read;
		const { file, settings, modes } = found;
		this.warnings.push(...read.aliasWarnings);
		const keys = new Map(
			[...read.names.keys()].map((word) => [
				word,
				Migration.keyOf(word, read, reads),
			])
		);
		const keyOf = (word: string) =>
			keys.get(word.toLowerCase()) ?? keywords.keyOf(word);
		for (const at of read.initFolders)
			this.initFolders.push({ at, key: at.key && keyOf(at.key) });
		const tree = await this.sourceTree(read, keyOf);
		const routes = Migration.routesOf(
			Object.keys(aliases),
			keyOf,
			keywords,
			layout,
			tree.used
		);
		this.reportTree(file, tree);
		for (const move of tree.moves) this.addRename(file, move);
		const tagged =
			Object.keys(settings.tags).length > 0 ||
			modes.some(({ tags }) => Object.keys(tags).length > 0);
		if (tagged) this.warnTags(file, settings, tree.tagged);
		const written = this.configs.length;
		for (const mode of modes) this.addConfig(found, mode, routes, written);
	}

	private routableAliases(
		file: string,
		aliases: Readonly<Record<string, string>>,
		warnings: Diagnostic[]
	): Record<string, string> {
		const routable: Record<string, string> = {};
		for (const [key, service] of Object.entries(aliases)) {
			const problem = !DeclaredKeys.isName(key)
				? "can't be a route key, which is letters and digits that start with a letter"
				: !Migration.isService(service.split(".")[0])
					? `sends files to ${service}, which is not a service`
					: undefined;
			if (problem === undefined) routable[key] = service;
			else
				warnings.push(
					warningDiagnostic(
						"legacy.aliasKey",
						{ resource: this.resource(file) },
						`the alias "${key}" ${problem}, so it has no route. Add the route by hand and rename the files that use it.`
					)
				);
		}
		return routable;
	}

	private static isService(name: string): boolean {
		return isSupportedService(name) || LegacyKeywords.isNestedService(name);
	}

	private static routesOf(
		aliases: readonly string[],
		keyOf: (word: string) => string,
		keywords: LegacyKeywords,
		layout: LayoutSettings,
		used: ReadonlySet<string>
	): Record<string, string> {
		const words = [
			...ALWAYS_ROUTED,
			...[
				...new Set([
					...aliases.map((key) => key.toLowerCase()),
					...used,
				]),
			]
				.filter((word) => !ALWAYS_ROUTED.includes(word))
				.sort(),
		];
		const routes: Record<string, string> = {};
		for (const word of new Set(words))
			routes[keyOf(word)] = keywords.targetOf(word, layout);
		routes[DeclaredKeys.FALLBACK_ROUTE] =
			LegacyKeywords.fallbackTarget(layout);
		return routes;
	}

	private addConfig(
		{ file, settings, project }: FoundConfig,
		mode: LegacyMode,
		routes: Record<string, string>,
		written: number
	): void {
		const output = posix(path.normalize(mode.output));
		const outputDir = path.posix.dirname(output);
		const stem = path.posix
			.basename(output)
			.replace(/\.project\.json$/, "");
		const fileName = path.posix.join(outputDir, configFileName(stem));
		const taken = this.configs.find(
			(config) => config.fileName === fileName
		);
		if (taken) {
			this.warnings.push(
				warningDiagnostic(
					"legacy.outputClash",
					{ resource: this.resource(file) },
					`its ${mode.name} mode wrote ${output}, as an earlier mode did, so init writes one ${fileName}. Copy it under another name to keep both.`
				)
			);
			return;
		}
		const fromOutput = (sourcePath: string) =>
			posix(path.relative(outputDir, path.normalize(sourcePath))) || ".";
		const compiled = !settings.source.some((sourcePath) =>
			containsPosix(
				posix(path.normalize(mode.build)),
				posix(path.normalize(sourcePath))
			)
		);
		const {
			tree,
			globIgnorePaths: projectIgnores,
			...rojoKeys
		} = project as Fields & { globIgnorePaths?: unknown };
		const globIgnorePaths = [
			...new Set([
				...strings(projectIgnores),
				...settings.globIgnorePaths,
				...mode.globIgnorePaths,
			]),
		];
		const config: RogenConfig = {
			...(rojoKeys as RogenConfig),
			sourcePaths: settings.source.map(fromOutput),
			routes,
			...(compiled && { compiledPath: fromOutput(mode.build) }),
			...(globIgnorePaths.length > 0 && { globIgnorePaths }),
			...(isObject(tree) && { tree: tree as RogenConfig["tree"] }),
		};
		const same = this.configs
			.slice(written)
			.find(
				(other) => stringifyJson(other.config) === stringifyJson(config)
			);
		if (same) {
			this.warnings.push(
				warningDiagnostic(
					"legacy.outputClash",
					{ resource: this.resource(file) },
					`its ${mode.name} mode wrote ${output}, the same as ${same.fileName} without v1's tags, so init writes no config for it, and it stays as v1 left it. Copy ${same.fileName} to ${fileName} to write it again.`
				)
			);
			return;
		}
		this.configs.push({ fileName, config });
	}

	private addRename(file: string, move: PlannedMove): void {
		const planned = this.renames.get(move.from);
		if (planned === undefined) {
			this.renames.set(move.from, move);
			return;
		}
		if (planned.to !== move.to)
			this.warnings.push(
				warningDiagnostic(
					"legacy.renameClash",
					{ resource: this.resource(move.from) },
					`${file} routes this file as ${path.posix.basename(move.to)}, and another config as ${path.posix.basename(planned.to)}, so init renames it to ${path.posix.basename(planned.to)}. Check where it lands with 'rogen where'.`
				)
			);
	}

	private reportTree(file: string, tree: LegacySourceTree): void {
		for (const { marker, folder } of tree.markers)
			this.warnings.push(
				warningDiagnostic(
					"legacy.marker",
					{ resource: this.resource(`${folder}/.${marker}`) },
					MARKER_ADVICE[marker]
				)
			);
		for (const { file: kept, name } of tree.typeScript)
			this.warnings.push(
				warningDiagnostic(
					"legacy.typeScriptName",
					{ resource: this.resource(kept) },
					`v1 routed this file by a word in its name. init leaves it: rename it to ${name} and update its imports.`
				)
			);
		for (const { at, kind, before, after, remedy } of tree.outranked)
			this.warnings.push(
				warningDiagnostic(
					"legacy.outrankedRoute",
					{ resource: this.resource(at) },
					`v1 put this ${kind} in ${before}, v2 puts it in ${after}. To keep it in ${before}, ${Migration.adviceFor(remedy)}.`
				)
			);
		for (const inner of tree.innerFolders.values())
			this.warnings.push(
				warningDiagnostic(
					"legacy.outrankedRoute",
					{ resource: this.resource(inner.folder) },
					Migration.innerFolderMessage(inner)
				)
			);
		for (const { file: kept, name } of tree.initModules)
			this.warnings.push(
				warningDiagnostic(
					"legacy.renameClash",
					{ resource: this.resource(kept) },
					`v1 routed this file by a word in its name, and named its module init. In v2 ${name} would be the script of its folder, so init leaves it: rename it to ${name.replace("init", "Setup")}, or another name, and update paths to it.`
				)
			);
		for (const { file: kept, name } of tree.clashes)
			this.warnings.push(
				warningDiagnostic(
					"legacy.renameClash",
					{ resource: this.resource(kept) },
					`v1 routed this file by a word in its name, and ${name}, which keeps it there in v2, is taken. init leaves it: rename one of them. ${file} is the config that routed it.`
				)
			);
	}

	private static adviceFor(remedy: Remedy): string {
		switch (remedy.kind) {
			case "move":
				return `move it to ${remedy.to}`;
			case "marker":
				return `rename its ${remedy.from} marker to ${remedy.to}`;
			case "mount":
				return MOUNT_ADVICE;
		}
	}

	private static innerFolderMessage({
		folder,
		holdsInit,
		v1Name,
	}: InnerFolder): string {
		const name = path.posix.basename(folder);
		return v1Name === undefined
			? `v1 left this folder out of the path of its files, since its name is a route. v2 goes by the route around it, so it stays a folder there. To leave it out, ${holdsInit ? "move its files up into the folder that holds it" : `rename it to (${name})`}.`
			: `v1 named this folder ${v1Name}, after its route. v2 goes by the route around it, so it keeps the name ${name}. To keep v1's name, rename it to ${v1Name}.`;
	}

	private warnTags(
		file: string,
		settings: LegacySettings,
		tagged: readonly string[]
	): void {
		const tags = Object.keys(settings.tags);
		this.warnings.push(
			warningDiagnostic(
				"legacy.tags",
				{ resource: this.resource(file) },
				`v1's tags${tags.length > 0 ? ` (${joinedWithAnd(tags)})` : ""} aren't carried over${tagged.length > 0 ? ` (${joinedBriefly(tagged, LISTED_SHOWN)})` : ""}. Move each tag's files into a folder, and list it last in "sourcePaths".`
			)
		);
	}
}
