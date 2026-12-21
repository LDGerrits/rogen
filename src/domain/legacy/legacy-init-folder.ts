import path from "path";
import { tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileReader,
	FileType,
} from "../../platform/file-system/file-system-service.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { escaped } from "./legacy-keywords.js";

const RUN_SUFFIX = /\.(server|client)\.(tsx?|luau|lua)$/;

const NAMES_PATHS = /\.(luau|lua|luaurc|jsonc?|json5|toml|ya?ml)$/i;

const UNREAD_FOLDERS = new Set([
	".git",
	"node_modules",
	"Packages",
	"ServerPackages",
	"DevPackages",
	"roblox_packages",
	"roblox_server_packages",
]);

const FALLBACK = "shared";

export interface FoundInitFolder {
	readonly folder: string;
	readonly init: string;
	readonly keyword?: string;
	readonly governed: boolean;
	readonly files: readonly string[];
}

interface Stray {
	readonly file: string;
	readonly target: string;
	readonly lostFolder?: string;
}

/** A folder v1 mounted whole, since it holds an init script. */
export class LegacyInitFolder {
	readonly folder: string;
	readonly key: string | undefined;
	readonly strays: readonly Stray[];
	private readonly target: string;

	constructor(
		private readonly found: FoundInitFolder,
		private readonly routes: Readonly<Record<string, string>>
	) {
		const { folder, keyword, governed, files } = found;
		this.folder = folder;
		this.target = routes[keyword ?? DeclaredKeys.FALLBACK_ROUTE];
		this.key = governed
			? undefined
			: [keyword ?? FALLBACK, ...Object.keys(routes)].find(
					(key) =>
						key !== DeclaredKeys.FALLBACK_ROUTE &&
						routes[key] === this.target
				);
		this.strays = files.flatMap((file) => this.strayAt(file) ?? []);
	}

	get isLuau(): boolean {
		return !this.found.files.some((file) => /\.tsx?$/i.test(file));
	}

	private strayAt(file: string): Stray | undefined {
		const lostFolder = file
			.split("/")
			.slice(0, -1)
			.find((name) => this.isRoute(name.replace(/^\((.*)\)$/, "$1")));
		const key =
			lostFolder?.replace(/[()]/g, "").toLowerCase() ??
			RUN_SUFFIX.exec(file)?.[1] ??
			DeclaredKeys.FALLBACK_ROUTE;
		const target = this.routes[key];
		return lostFolder === undefined && target === this.target
			? undefined
			: { file, target, ...(lostFolder && { lostFolder }) };
	}

	private isRoute(name: string): boolean {
		return Object.hasOwn(this.routes, name.toLowerCase());
	}

	warning(resource: string, key: string | undefined): Diagnostic {
		const stray =
			this.strays.find(({ target }) => target !== this.target) ??
			this.strays[0];
		const lost =
			stray.target === this.target
				? ` without its ${stray.lostFolder} folder`
				: "";
		const name = path.posix.basename(this.folder);
		const advice =
			key === undefined
				? `add a route to ${this.target}, and rename the folder to ${name}@ and the key of that route`
				: `rename it to ${name}@${key}`;
		return warningDiagnostic(
			"legacy.initFolder",
			{ resource },
			`v1 kept this folder together in ${this.target}, since it holds ${this.found.init}. v2 routes each file by its own path, and puts ${stray.file} in ${stray.target}${lost}. To keep it together, ${advice}. Then update the paths that go through it.`
		);
	}
}

export async function foldersInPaths(
	files: FileReader,
	root: string,
	folders: readonly string[],
	written: ReadonlySet<string>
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
	const read = async (at: string): Promise<void> => {
		const listing = await tryWithAsync(() =>
			files.readDirectory(path.join(root, at))
		);
		for (const [name, type] of listing.unwrapOr([])) {
			const file = path.posix.join(at, name);
			if (type === FileType.Directory) {
				if (!UNREAD_FOLDERS.has(name)) await read(file);
				continue;
			}
			if (!NAMES_PATHS.test(name) || written.has(file)) continue;
			const text = (
				await tryWithAsync(() => files.readFile(path.join(root, file)))
			).unwrapOr("");
			for (const { folder, pattern } of patterns)
				if (pattern.test(text)) named.add(folder);
		}
	};
	await read(".");
	return named;
}
