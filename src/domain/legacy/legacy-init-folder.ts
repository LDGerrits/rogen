import path from "path";
import { ignoringGlob } from "../../base/glob.js";
import { toPosix } from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileReader,
	FileType,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { folderNameOf, readFolderName } from "../write/write.js";
import { escaped } from "./legacy-keywords.js";

const RUN_SUFFIX = /\.(server|client)\.(tsx?|luau|lua)$/;

const AT_KEY = /@([^@.)]+)(?=[^@]*$)/;

const NAMES_PATHS = /\.(luau|lua|luaurc|jsonc?|json5|toml|ya?ml)$/i;

const UNREAD_FOLDERS = new Set([".git", "node_modules"]);

const FALLBACK = "shared";

export const MOUNT_ADVICE = "mount it with a $path node in the tree";

/** Gives `Shop@Server` for `Shop`, and `(Shop@Server)` for `(Shop)`. */
export function withRoute(folder: string, key: string): string {
	const parts = readFolderName(path.posix.basename(folder));
	return path.posix.join(
		path.posix.dirname(folder),
		folderNameOf({ ...parts, name: `${parts.name}@${key}` })
	);
}

export interface FoundInitFolder {
	readonly folder: string;
	readonly init: string;
	readonly keyword?: string;
	readonly outer?: string;
	readonly contents: readonly string[];
}

interface Landing {
	readonly file: string;
	readonly target: string;
	readonly hoisted: boolean;
	readonly lostName: string | undefined;
	readonly movedByRoute: boolean;
	readonly movedByName: boolean;
}

/** A folder v1 mounted whole, since it holds an init script. */
export class LegacyInitFolder {
	readonly folder: string;
	readonly key: string | undefined;
	/** Whether v2 routes a part of it by itself, unless the folder has a route. */
	readonly isSplit: boolean;
	/** Whether v2 drops a name in it from the path, even in a folder with a route. */
	readonly losesNames: boolean;
	private readonly target: string;
	private readonly outerTarget: string | undefined;
	private readonly contents: readonly string[];

	constructor(
		private readonly found: FoundInitFolder,
		private readonly routes: Readonly<Record<string, string>>
	) {
		const { folder, keyword, outer, contents } = found;
		const name = path.posix.basename(folder);
		this.folder = folder;
		this.contents = readFolderName(name).hoisted
			? contents.map((file) => `${name}/${file}`)
			: contents;
		this.target = routes[keyword ?? DeclaredKeys.FALLBACK_ROUTE];
		this.outerTarget = outer === undefined ? undefined : routes[outer];
		this.key =
			outer === undefined
				? [keyword ?? FALLBACK, ...Object.keys(routes)].find(
						(key) =>
							key !== DeclaredKeys.FALLBACK_ROUTE &&
							routes[key] === this.target
					)
				: undefined;
		const moved = this.moved(this.outerTarget);
		this.isSplit = moved.some(({ movedByRoute }) => movedByRoute);
		this.losesNames = moved.some(({ movedByName }) => movedByName);
	}

	get isLuau(): boolean {
		return !this.contents.some((file) => /\.tsx?$/i.test(file));
	}

	private moved(governing: string | undefined): Landing[] {
		return this.contents
			.map((file) => this.landingOf(file, governing))
			.filter(
				({ movedByRoute, movedByName }) => movedByRoute || movedByName
			);
	}

	private landingOf(file: string, governing: string | undefined): Landing {
		const names = file.split("/");
		const folders = names.slice(0, -1);
		const routed = names
			.map((written, index) => {
				const at = AT_KEY.exec(written);
				const word =
					at?.[1] ??
					(index < folders.length
						? readFolderName(written).name
						: "");
				return {
					key: word.toLowerCase(),
					written: at?.[0] ?? written,
					isAt: at !== null,
				};
			})
			.filter(({ key }) => Object.hasOwn(this.routes, key));
		const routing = governing === undefined ? routed[0] : undefined;
		const target =
			governing ??
			this.routes[
				routing?.key ??
					RUN_SUFFIX.exec(file)?.[1] ??
					DeclaredKeys.FALLBACK_ROUTE
			];
		const hoisted = names.some((name) => readFolderName(name).hoisted);
		const dropped =
			folders.find((name) => readFolderName(name).invisible) ??
			routed.find(({ isAt }) => isAt)?.written;
		return {
			file,
			target,
			hoisted,
			lostName: dropped ?? routing?.written,
			movedByRoute:
				governing === undefined &&
				!routing?.isAt &&
				(routing !== undefined || target !== this.target),
			movedByName: hoisted || dropped !== undefined,
		};
	}

	warning(
		resource: string,
		key: string | undefined,
		renamed: boolean
	): Diagnostic {
		const moved = this.moved(renamed ? this.target : this.outerTarget);
		const { file, target, hoisted, lostName } =
			moved.find((landing) => landing.target !== this.target) ?? moved[0];
		const landing =
			target !== this.target
				? `puts ${file} in ${target}`
				: hoisted
					? `puts ${file} directly in ${target}`
					: `leaves ${lostName} out of the path of ${file}`;
		const name = path.posix.basename(this.folder);
		const advice = this.losesNames
			? MOUNT_ADVICE
			: key === undefined
				? `add a route to ${this.target}, rename the folder to ${withRoute(name, "<key>")} with the key of that route, and update paths through it`
				: `rename it to ${withRoute(name, key)}, and update paths through it`;
		return warningDiagnostic(
			"legacy.initFolder",
			{ resource },
			`v1 kept this folder together in ${this.target}, since it holds ${this.found.init}, but v2 ${landing}. To keep it whole, ${advice}.`
		);
	}
}

/** The files, nested projects and empty folders v2 places below a folder. */
export async function contentsOf(
	files: FileReader,
	folder: string,
	syncRules: SyncRules,
	ignored: readonly string[],
	within = ""
): Promise<string[]> {
	const posixOf = (name: string) => toPosix(path.join(folder, within, name));
	const listing = await tryWithAsync(() =>
		files.readDirectory(path.join(folder, within))
	);
	const entries = listing
		.unwrapOr([])
		.filter(([name]) => ignoringGlob(posixOf(name), ignored) === undefined)
		.sort(([a], [b]) => a.localeCompare(b));
	const project = RojoFile.DEFAULT_PROJECTS.find((each) =>
		entries.some(([name]) => name === each)
	);
	if (project !== undefined) return [path.posix.join(within, project)];
	const found: string[] = [];
	for (const [name, type] of entries) {
		const at = path.posix.join(within, name);
		if (isDirectoryType(type))
			found.push(
				...(await contentsOf(files, folder, syncRules, ignored, at))
			);
		else if (RojoFile.at(posixOf(name), syncRules).kind !== undefined)
			found.push(at);
	}
	return found.length > 0 || within === "" ? found : [`${within}/`];
}

export interface PathSources {
	readonly texts: readonly string[];
	readonly dirs: readonly string[];
	readonly skipped: ReadonlySet<string>;
}

export async function foldersInPaths(
	files: FileReader,
	folders: readonly string[],
	{ texts, dirs, skipped }: PathSources
): Promise<ReadonlySet<string>> {
	const patterns = folders.map((folder) => {
		const name = escaped(path.posix.basename(folder));
		return {
			folder,
			pattern: new RegExp(
				`(?<![\\w-])${name}[/\\\\]|[/\\\\]${name}(?![\\w-])`,
				"i"
			),
		};
	});
	const named = new Set<string>();
	const note = (text: string) => {
		for (const { folder, pattern } of patterns)
			if (pattern.test(text)) named.add(folder);
	};
	const read = async (dir: string): Promise<void> => {
		const listing = await tryWithAsync(() => files.readDirectory(dir));
		for (const [name, type] of listing.unwrapOr([])) {
			const at = path.join(dir, name);
			if (UNREAD_FOLDERS.has(name) || skipped.has(at)) continue;
			if (type === FileType.Directory) await read(at);
			else if (NAMES_PATHS.test(name))
				note(
					(await tryWithAsync(() => files.readFile(at))).unwrapOr("")
				);
		}
	};
	texts.forEach(note);
	for (const dir of dirs) await read(dir);
	return named;
}
