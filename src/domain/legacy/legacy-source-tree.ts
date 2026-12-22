import path from "path";
import { tryWithAsync } from "../../base/result.js";
import {
	FileReader,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { PlannedMove } from "../init/project-migration.js";
import { FoundInitFolder } from "./legacy-init-folder.js";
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
}

export interface OutrankedPath {
	readonly at: string;
	readonly kind: "file" | "folder";
	readonly before: string;
	readonly after: string;
}

interface Flags {
	readonly structure: boolean;
	readonly verbatim: boolean;
	readonly tagged: boolean;
	readonly outer?: string;
	readonly deepest?: string;
	readonly inner: readonly string[];
}

const routedBy = (flags: Flags, word: string): Flags => ({
	...flags,
	outer: flags.outer ?? word,
	deepest: word,
});

export class LegacySourceTree {
	readonly used = new Set<string>();
	readonly moves: PlannedMove[] = [];
	readonly markers: { marker: LegacyMarker; folder: string }[] = [];
	readonly tagged: string[] = [];
	readonly typeScript: KeptName[] = [];
	readonly clashes: KeptName[] = [];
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
		private readonly targetOf: (keyword: string) => string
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
			const spelled = name.replace(/^\((.*)\)$/, "$1");
			const word = spelled.toLowerCase();
			const routes = !flags.structure && this.keywords.has(word);
			const within = this.relative(path.join(folder, name));
			if (routes) {
				this.used.add(word);
				this.noteName(word, within, spelled);
			}
			const staysNamed =
				routes && flags.outer !== undefined && spelled === name;
			await this.walk(path.join(folder, name), {
				...(routes ? routedBy(flags, word) : flags),
				tagged: flags.tagged || this.knownTags.has(word),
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
		const governed = flags.outer !== undefined;
		if (governed) this.compare(at, "folder", flags, keyword);
		else if (this.sourceRoots.has(at) || /^[(^]|@/.test(path.basename(at)))
			return;
		else if (keyword !== undefined) this.used.add(keyword);
		this.initFolders.push({
			folder: at,
			init: inits[0],
			...(keyword !== undefined && { keyword }),
			governed,
			files: governed ? [] : await this.sourcesIn(folder),
		});
	}

	private async sourcesIn(folder: string, within = ""): Promise<string[]> {
		const listing = await tryWithAsync(() =>
			this.files.readDirectory(path.join(folder, within))
		);
		const found: string[] = [];
		for (const [name, type] of [...listing.unwrapOr([])].sort(([a], [b]) =>
			a.localeCompare(b)
		)) {
			const at = path.posix.join(within, name);
			if (isDirectoryType(type))
				found.push(...(await this.sourcesIn(folder, at)));
			else if (isSource(name) && !name.endsWith(META_SUFFIX))
				found.push(at);
		}
		return found;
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
			routed = routedBy(routed, word.toLowerCase());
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
		flags: Flags,
		named?: string
	): void {
		const before = named ?? flags.deepest;
		const after = flags.outer ?? named;
		if (before === undefined || after === undefined) return;
		const [v1, v2] = [this.targetOf(before), this.targetOf(after)];
		if (v1 !== v2) {
			this.outranked.push({ at, kind, before: v1, after: v2 });
			return;
		}
		if (kind === "file" && path.posix.basename(at).startsWith("^")) return;
		for (const folder of flags.inner)
			this.innerFolders.set(folder, { folder, holdsInit: folder === at });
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
		this.compare(file, "file", flags, affix?.keyword);
		if (!affix) return;
		this.used.add(affix.keyword);
		if (ROJO_SUFFIXES.has(affix.written.toLowerCase()) && isScript(name))
			return;
		const key = this.keyOf(affix.keyword);
		const governed =
			flags.outer !== undefined && this.keyOf(flags.outer) !== key;
		if (
			governed &&
			this.targetOf(flags.outer!) !== this.targetOf(affix.keyword)
		)
			return;
		this.noteName(affix.keyword, file);
		const renamed = `${hoisted ? "^" : ""}${flags.verbatim ? bare : affix.stripped}${governed ? "" : `@${key}`}`;
		const to = `${renamed}${extension}`;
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
