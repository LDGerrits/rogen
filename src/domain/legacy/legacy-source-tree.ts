import path from "path";
import { tryWithAsync } from "../../base/result.js";
import {
	FileReader,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { PlannedMove } from "../init/project-migration.js";
import { RojoFile } from "../rojo/rojo.js";
import { FoundInitFolder, withRoute } from "./legacy-init-folder.js";
import { LegacyKeywords } from "./legacy-keywords.js";

const DATA_EXTENSIONS = new Set([
	".csv",
	".txt",
	".json",
	".toml",
	".yaml",
	".yml",
	".msgpack",
	".md",
]);

const META_SUFFIX = ".meta.json";

const isDeclaration = (name: string) => name.toLowerCase().endsWith(".d.ts");

const isScript = (name: string) =>
	/\.(tsx?|luau|lua)$/i.test(name) && !isDeclaration(name);

const isTypeScript = (name: string) =>
	/\.tsx?$/i.test(name) && !isDeclaration(name);

const isSource = (name: string) =>
	isScript(name) ||
	/\.(rbxm|rbxmx)$/i.test(name) ||
	(!isDeclaration(name) &&
		!name.startsWith(".") &&
		DATA_EXTENSIONS.has(path.extname(name).toLowerCase()));

const isInitFile = (name: string) =>
	isScript(name) && /^(index|init)([.-][a-z0-9_]+)?\./i.test(name);

const ROJO_SUFFIXES = new Set([".server", ".client"]);

export type LegacyMarker = "structure" | "unwrap" | "sync";

const MARKERS = new Set(["structure", "verbatim", "unwrap"]);

export interface KeptName {
	readonly file: string;
	readonly name: string;
}

export interface InnerFolder {
	readonly folder: string;
	readonly holdsInit: boolean;
	readonly v1Name?: string;
}

export type Remedy =
	| { readonly kind: "move"; readonly to: string }
	| { readonly kind: "marker"; readonly from: string; readonly to: string }
	| { readonly kind: "mount" };

export interface OutrankedPath {
	readonly at: string;
	readonly kind: "file" | "folder";
	readonly before: string;
	readonly after: string;
	readonly remedy: Remedy;
}

interface Route {
	readonly outer: string;
	readonly deepest: string;
	readonly folder: string;
	readonly byMarker: boolean;
}

interface Flags {
	readonly structure: boolean;
	readonly verbatim: boolean;
	readonly tagged: boolean;
	readonly inFeature: boolean;
	readonly route?: Route;
	readonly inner: readonly string[];
}

const routedBy = (
	flags: Flags,
	word: string,
	folder: string,
	byMarker: boolean
): Flags => ({
	...flags,
	route: {
		...(flags.route ?? { outer: word, folder, byMarker }),
		deepest: word,
	},
});

const unwrapped = (name: string) => name.replace(/^\((.*)\)$/, "$1");

export class LegacySourceTree {
	readonly used = new Set<string>();
	readonly moves: PlannedMove[] = [];
	readonly markers: { marker: LegacyMarker; folder: string }[] = [];
	readonly tagged: string[] = [];
	readonly typeScript: KeptName[] = [];
	readonly clashes: KeptName[] = [];
	/** Modules that v1 named `init`, which v2 would read as their folder's script. */
	readonly initModules: KeptName[] = [];
	readonly outranked: OutrankedPath[] = [];
	readonly innerFolders = new Map<string, InnerFolder>();
	readonly initFolders: FoundInitFolder[] = [];
	readonly names = new Map<string, Map<string, string | undefined>>();

	private readonly sourceRoots = new Set<string>();

	constructor(
		private readonly files: FileReader,
		private readonly root: string,
		private readonly keywords: LegacyKeywords,
		private readonly knownTags: ReadonlySet<string>,
		private readonly verbatim: boolean,
		private readonly keyOf: (keyword: string) => string,
		private readonly targetOf: (keyword: string) => string,
		private readonly contentsOf: (folder: string) => Promise<string[]>
	) {}

	noteName(keyword: string, file: string, folderName?: string): void {
		const names =
			this.names.get(keyword) ?? new Map<string, string | undefined>();
		names.set(file, folderName);
		this.names.set(keyword, names);
	}

	async scan(sourcePaths: readonly string[]): Promise<this> {
		for (const sourcePath of sourcePaths)
			this.sourceRoots.add(
				this.relative(path.resolve(this.root, sourcePath))
			);
		for (const sourcePath of sourcePaths)
			await this.walk(path.resolve(this.root, sourcePath), {
				structure: false,
				verbatim: this.verbatim,
				tagged: false,
				inFeature: false,
				inner: [],
			});
		return this;
	}

	private relative(file: string): string {
		return path.relative(this.root, file).split(path.sep).join("/");
	}

	private async walk(folder: string, inherited: Flags): Promise<void> {
		const listing = await tryWithAsync(() =>
			this.files.readDirectory(folder)
		);
		if (listing.isErr()) return;
		const entries = [...listing.value].sort(([a], [b]) =>
			a.localeCompare(b)
		);
		const names = entries
			.filter(([, type]) => isFileType(type))
			.map(([name]) => name);
		const flags = this.readMarkers(folder, names, inherited);
		if (names.includes(".sync")) {
			this.markers.push({
				marker: "sync",
				folder: this.relative(folder),
			});
			return;
		}
		const inits = names.filter(isInitFile);
		if (inits.length > 0) {
			await this.readInitFolder(folder, inits, flags);
			return;
		}
		const taken = new Set(names);
		for (const name of names) {
			if (
				name.startsWith(".") ||
				!isSource(name) ||
				name.endsWith(META_SUFFIX)
			)
				continue;
			this.readName(folder, name, flags, taken);
		}
		for (const [name, type] of entries) {
			if (!isDirectoryType(type)) continue;
			const spelled = unwrapped(name);
			const word = spelled.toLowerCase();
			const routes = !flags.structure && this.keywords.has(word);
			const within = this.relative(path.join(folder, name));
			if (routes) {
				this.used.add(word);
				this.noteName(word, within, spelled);
			}
			const staysNamed =
				routes && flags.route !== undefined && spelled === name;
			await this.walk(path.join(folder, name), {
				...(routes ? routedBy(flags, word, within, false) : flags),
				tagged: flags.tagged || this.knownTags.has(word),
				inFeature: flags.inFeature || (!routes && spelled === name),
				inner: staysNamed ? [...flags.inner, within] : flags.inner,
			});
		}
	}

	private async readInitFolder(
		folder: string,
		inits: readonly string[],
		flags: Flags
	): Promise<void> {
		const stems = inits.map((init) => path.parse(init).name);
		if (
			flags.structure ||
			flags.tagged ||
			stems.some((stem) => this.isTagged(stem))
		)
			return;
		const [keyword, ...others] = new Set(
			stems.map((stem) => this.keywords.affixOf(stem)?.keyword)
		);
		if (others.length > 0) return;
		const at = this.relative(folder);
		const name = path.posix.basename(at);
		const { route, inFeature } = flags;
		const isInvisible = unwrapped(name) !== name;
		if (route) {
			const v1Name =
				!isInvisible && !this.keywords.has(name)
					? name
					: inFeature
						? ""
						: route.deepest;
			this.compare(
				at,
				"folder",
				flags,
				keyword,
				(mark) => `${v1Name}${mark}`
			);
		} else if (
			this.sourceRoots.has(at) ||
			name.includes("@") ||
			(isInvisible && !inFeature)
		)
			return;
		if (keyword !== undefined) this.used.add(keyword);
		const decides = keyword ?? route?.deepest;
		this.initFolders.push({
			folder: at,
			init: inits[0],
			...(decides !== undefined && { keyword: decides }),
			...(route && { outer: route.outer }),
			contents: await this.contentsOf(folder),
		});
	}

	private isTagged(stem: string): boolean {
		return stem
			.split(/[.\-_+]/)
			.some((part) => this.knownTags.has(part.toLowerCase()));
	}

	private readMarkers(
		folder: string,
		names: readonly string[],
		inherited: Flags
	): Flags {
		let { structure, verbatim, tagged } = inherited;
		let routed: Flags = inherited;
		for (const name of names) {
			if (!name.startsWith(".")) continue;
			const word = name.slice(1).toLowerCase();
			if (MARKERS.has(word)) {
				if (word === "verbatim") verbatim = true;
				else {
					if (word === "structure") structure = true;
					this.markers.push({
						marker: word as LegacyMarker,
						folder: this.relative(folder),
					});
				}
			} else if (this.knownTags.has(word)) tagged = true;
		}
		for (const name of names) {
			const word = name.slice(1);
			if (
				!name.startsWith(".") ||
				structure ||
				MARKERS.has(word.toLowerCase()) ||
				!this.keywords.has(word)
			)
				continue;
			this.used.add(word.toLowerCase());
			routed = routedBy(
				routed,
				word.toLowerCase(),
				this.relative(folder),
				true
			);
			const marker = this.relative(path.join(folder, name));
			this.noteName(word.toLowerCase(), marker);
			this.moves.push({
				from: marker,
				to: this.relative(
					path.join(folder, `@${this.keyOf(word.toLowerCase())}`)
				),
			});
		}
		return { ...routed, structure, verbatim, tagged };
	}

	private compare(
		at: string,
		kind: OutrankedPath["kind"],
		{ route, inFeature, inner }: Flags,
		named: string | undefined,
		nameWith: (mark: string) => string
	): void {
		if (!route) return;
		const before = named ?? route.deepest;
		const [v1, v2] = [this.targetOf(before), this.targetOf(route.outer)];
		if (v1 !== v2) {
			this.outranked.push({
				at,
				kind,
				before: v1,
				after: v2,
				remedy: this.remedy(at, route, this.keyOf(before), nameWith),
			});
			return;
		}
		if (kind === "file" && path.posix.basename(at).startsWith("^")) return;
		for (const folder of inner) {
			const holdsInit = folder === at;
			const v1Name = holdsInit && !inFeature ? route.deepest : undefined;
			if (v1Name !== path.posix.basename(folder))
				this.innerFolders.set(folder, {
					folder,
					holdsInit,
					...(v1Name !== undefined && { v1Name }),
				});
		}
	}

	private remedy(
		at: string,
		{ outer, folder, byMarker }: Route,
		key: string,
		nameWith: (mark: string) => string
	): Remedy {
		if (byMarker && at === folder)
			return {
				kind: "marker",
				from: `@${this.keyOf(outer)}`,
				to: `@${key}`,
			};
		if (byMarker && this.sourceRoots.has(folder)) return { kind: "mount" };
		const between = path.posix
			.dirname(path.posix.relative(folder, at))
			.split("/")
			.filter((name) => !this.keywords.has(unwrapped(name)));
		return {
			kind: "move",
			to: path.posix.join(
				byMarker ? withRoute(folder, key) : path.posix.dirname(folder),
				...between,
				nameWith(byMarker ? "" : `@${key}`)
			),
		};
	}

	private readName(
		folder: string,
		name: string,
		flags: Flags,
		taken: Set<string>
	): void {
		const extension = path.extname(name);
		const stem = name.slice(0, -extension.length);
		const hoisted = stem.startsWith("^");
		const bare = hoisted ? stem.slice(1) : stem;
		const file = this.relative(path.join(folder, name));
		if (flags.tagged || this.isTagged(bare)) {
			this.tagged.push(file);
			return;
		}
		if (flags.structure) return;
		const affix = bare.includes("@")
			? undefined
			: this.keywords.affixOf(bare);
		const isRojoSuffix =
			affix !== undefined &&
			ROJO_SUFFIXES.has(affix.written.toLowerCase()) &&
			isScript(name);
		const stemWith = (mark: string) =>
			isRojoSuffix
				? stem
				: `${hoisted ? "^" : ""}${affix && !flags.verbatim ? affix.stripped : bare}${mark}`;
		this.compare(
			file,
			"file",
			flags,
			affix?.keyword,
			(mark) => `${stemWith(mark)}${extension}`
		);
		if (!affix) return;
		this.used.add(affix.keyword);
		if (isRojoSuffix) return;
		const outer = flags.route?.outer;
		const key = this.keyOf(affix.keyword);
		const governed = outer !== undefined && this.keyOf(outer) !== key;
		if (governed && this.targetOf(outer) !== this.targetOf(affix.keyword))
			return;
		this.noteName(affix.keyword, file);
		const renamed = stemWith(governed ? "" : `@${key}`);
		const to = `${renamed}${extension}`;
		if (
			!flags.verbatim &&
			affix.stripped === RojoFile.INIT_NAME &&
			isScript(name)
		) {
			this.initModules.push({ file, name: to });
			return;
		}
		if (isTypeScript(name)) {
			this.typeScript.push({ file, name: to });
			return;
		}
		if (taken.has(to)) {
			this.clashes.push({ file, name: to });
			return;
		}
		taken.add(to);
		this.moves.push({
			from: file,
			to: this.relative(path.join(folder, to)),
		});
		const meta = `${stem}${META_SUFFIX}`;
		if (taken.has(meta))
			this.moves.push({
				from: this.relative(path.join(folder, meta)),
				to: this.relative(
					path.join(folder, `${renamed}${META_SUFFIX}`)
				),
			});
	}
}
