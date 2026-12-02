import { compareByCodePoint } from "../../base/collections.js";
import path from "path";
import { PathSet, selfAndAncestors } from "../../base/path.js";
import { ignoresPathCase } from "../../base/platform.js";
import {
	FileSystemService,
	FileType,
	fileSystemError,
	isMissingPath,
} from "./file-system-service.js";

export interface FileDraft {
	readonly files: ReadonlyMap<string, string>;
	readonly directories: readonly string[];
	readonly moves: readonly { readonly from: string; readonly to: string }[];
	readonly removed?: readonly string[];
}

interface Move {
	readonly from: string;
	readonly to: string;
}

const afterMove = (at: string, { from, to }: Move) =>
	path.join(to, path.relative(from, at));

const keyOf = (at: string) => (ignoresPathCase ? at.toLowerCase() : at);

const indexBy = (moves: readonly Move[], side: "from" | "to") => {
	const index = new Map<string, number[]>();
	for (const [position, move] of moves.entries()) {
		const key = keyOf(move[side]);
		const positions = index.get(key);
		if (positions === undefined) index.set(key, [position]);
		else positions.push(position);
	}
	return index;
};

const firstFrom = (positions: readonly number[] | undefined, from: number) => {
	if (positions === undefined) return undefined;
	let low = 0;
	let high = positions.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (positions[middle]! < from) low = middle + 1;
		else high = middle;
	}
	return positions[low];
};

const lastBefore = (positions: readonly number[] | undefined, end: number) => {
	if (positions === undefined) return undefined;
	let low = 0;
	let high = positions.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (positions[middle]! < end) low = middle + 1;
		else high = middle;
	}
	return low === 0 ? undefined : positions[low - 1];
};

const beforeMove = (at: string, { from, to }: Move) =>
	path.join(from, path.relative(to, at));

export class DraftFileReader implements FileSystemService {
	declare readonly _serviceBrand: undefined;

	private readonly files = new Map<string, string>();
	private readonly folders = new Set<string>();
	private readonly moves: readonly Move[];
	private readonly movesFrom: ReadonlyMap<string, readonly number[]>;
	private readonly movesTo: ReadonlyMap<string, readonly number[]>;
	private readonly landings: readonly string[];
	private readonly landedIn = new Map<string, number[]>();
	private readonly filesIn = new Map<string, string[]>();
	private readonly foldersIn = new Map<string, string[]>();
	private readonly listings = new Map<
		string,
		Promise<readonly [string, FileType][]>
	>();
	private readonly removed: PathSet;
	private readonly anyRemoved: boolean;

	constructor(
		draft: FileDraft,
		@FileSystemService private readonly base: FileSystemService
	) {
		this.moves = draft.moves.map(({ from, to }) => ({
			from: path.resolve(from),
			to: path.resolve(to),
		}));
		this.movesFrom = indexBy(this.moves, "from");
		this.movesTo = indexBy(this.moves, "to");
		const removed = (draft.removed ?? []).map((at) => path.resolve(at));
		this.removed = new PathSet(removed);
		this.anyRemoved = removed.length > 0;
		for (const [file, content] of draft.files)
			this.files.set(path.resolve(file), content);
		for (const file of this.files.keys()) {
			const directory = path.dirname(file);
			this.addFolders(directory);
			DraftFileReader.append(this.filesIn, directory, file);
		}
		for (const directory of draft.directories)
			this.addFolders(path.resolve(directory));
		this.landings = this.moves.map(({ to }, index) =>
			this.movedOn(to, index + 1)
		);
		for (const [index, landed] of this.landings.entries()) {
			const directory = path.dirname(landed);
			this.addFolders(directory);
			DraftFileReader.append(this.landedIn, directory, index);
		}
	}

	async exists(filePath: string): Promise<boolean> {
		return (await this.typeOf(filePath)) !== undefined;
	}

	async isFile(filePath: string): Promise<boolean> {
		return (await this.typeOf(filePath)) === FileType.File;
	}

	async isDirectory(filePath: string): Promise<boolean> {
		return (await this.typeOf(filePath)) === FileType.Directory;
	}

	async readFileBytes(filePath: string): Promise<Uint8Array> {
		const drafted = this.files.get(path.resolve(filePath));
		if (drafted !== undefined) return new TextEncoder().encode(drafted);
		const source = this.sourceOf(path.resolve(filePath));
		if (source === undefined) throw DraftFileReader.missing(filePath);
		return this.base.readFileBytes(source);
	}

	async lastModified(filePath: string): Promise<number> {
		const resolved = path.resolve(filePath);
		if (this.files.has(resolved) || this.folders.has(resolved))
			return Date.now();
		const source = this.sourceOf(resolved);
		if (source === undefined) throw DraftFileReader.missing(filePath);
		return this.base.lastModified(source);
	}

	async createDirectory(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async writeFileBytes(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async copyFile(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async copyPermissions(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async readLink(filePath: string): Promise<string> {
		const source = this.sourceOf(path.resolve(filePath));
		if (source === undefined) throw DraftFileReader.missing(filePath);
		return this.base.readLink(source);
	}

	async writeFile(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async createFile(): Promise<boolean> {
		return DraftFileReader.readOnly();
	}

	async delete(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async rename(): Promise<void> {
		return DraftFileReader.readOnly();
	}

	async readFile(filePath: string): Promise<string> {
		const resolved = path.resolve(filePath);
		const drafted = this.files.get(resolved);
		if (drafted !== undefined) return drafted;
		const source = this.sourceOf(resolved);
		if (source === undefined) throw DraftFileReader.missing(filePath);
		return this.base.readFile(source);
	}

	async readDirectory(filePath: string): Promise<[string, FileType][]> {
		const resolved = path.resolve(filePath);
		let listing = this.listings.get(resolved);
		if (listing === undefined) {
			listing = this.listDirectory(filePath, resolved);
			this.listings.set(resolved, listing);
		}
		return [...(await listing)];
	}

	private async listDirectory(
		filePath: string,
		resolved: string
	): Promise<readonly [string, FileType][]> {
		const entries = new Map<string, FileType>();
		const source = this.sourceOf(resolved);
		const listed =
			source === undefined ? undefined : await this.baseEntries(source);
		const untouched = this.moves.length === 0 && !this.anyRemoved;
		for (const [name, type] of listed ?? []) {
			if (untouched) {
				entries.set(name, type);
				continue;
			}
			const child = path.join(resolved, name);
			if (
				!(this.anyRemoved && this.removed.has(child)) &&
				this.beforeEveryMove(child) !== undefined
			)
				entries.set(name, type);
		}
		for (const index of this.landedIn.get(resolved) ?? []) {
			const landed = this.landings[index]!;
			const from = this.sourceOf(landed);
			const type =
				from === undefined ? undefined : await this.baseTypeOf(from);
			if (type !== undefined) entries.set(path.basename(landed), type);
		}
		for (const file of this.filesIn.get(resolved) ?? [])
			entries.set(path.basename(file), FileType.File);
		for (const folder of this.foldersIn.get(resolved) ?? [])
			entries.set(path.basename(folder), FileType.Directory);
		if (listed === undefined && !this.folders.has(resolved))
			throw DraftFileReader.missing(filePath);
		return [...entries].sort(([a], [b]) => compareByCodePoint(a, b));
	}

	private async typeOf(filePath: string): Promise<FileType | undefined> {
		const resolved = path.resolve(filePath);
		if (this.files.has(resolved)) return FileType.File;
		if (this.folders.has(resolved)) return FileType.Directory;
		const source = this.sourceOf(resolved);
		return source === undefined ? undefined : this.baseTypeOf(source);
	}

	private async baseTypeOf(filePath: string): Promise<FileType | undefined> {
		if (await this.base.isFile(filePath)) return FileType.File;
		if (await this.base.isDirectory(filePath)) return FileType.Directory;
		return undefined;
	}

	private async baseEntries(
		folder: string
	): Promise<[string, FileType][] | undefined> {
		try {
			return await this.base.readDirectory(folder);
		} catch (error) {
			if (error instanceof Error && isMissingPath(error))
				return undefined;
			throw error;
		}
	}

	private movedOn(at: string, next: number): string {
		let moved = at;
		for (;;) {
			let found: number | undefined;
			for (const candidate of selfAndAncestors(moved)) {
				const position = firstFrom(
					this.positions("from", candidate, candidate === moved),
					next
				);
				if (
					position !== undefined &&
					(found === undefined || position < found)
				)
					found = position;
			}
			if (found === undefined) return moved;
			moved = afterMove(moved, this.moves[found]!);
			next = found + 1;
		}
	}

	// A move matches the path itself by its exact spelling, and the folders
	// above it as the file system compares names, so a rename of only the
	// case doesn't bring the old name back.
	private positions(
		side: "from" | "to",
		candidate: string,
		self: boolean
	): readonly number[] | undefined {
		const positions = (side === "from" ? this.movesFrom : this.movesTo).get(
			keyOf(candidate)
		);
		if (!self || !ignoresPathCase || positions === undefined)
			return positions;
		return positions.filter((at) => this.moves[at]![side] === candidate);
	}

	private sourceOf(resolved: string): string | undefined {
		return this.isRemoved(resolved)
			? undefined
			: this.beforeEveryMove(resolved);
	}

	private isRemoved(resolved: string): boolean {
		if (!this.anyRemoved) return false;
		for (const at of selfAndAncestors(resolved))
			if (this.removed.has(at)) return true;
		return false;
	}

	private beforeEveryMove(resolved: string): string | undefined {
		if (this.moves.length === 0) return resolved;
		let at = resolved;
		let end = this.moves.length;
		for (;;) {
			let brought: number | undefined;
			let taken: number | undefined;
			for (const candidate of selfAndAncestors(at)) {
				const self = candidate === at;
				const bringer = lastBefore(
					this.positions("to", candidate, self),
					end
				);
				if (
					bringer !== undefined &&
					(brought === undefined || bringer > brought)
				)
					brought = bringer;
				const taker = lastBefore(
					this.positions("from", candidate, self),
					end
				);
				if (
					taker !== undefined &&
					(taken === undefined || taker > taken)
				)
					taken = taker;
			}
			if (
				brought !== undefined &&
				(taken === undefined || brought >= taken)
			) {
				at = beforeMove(at, this.moves[brought]!);
				end = brought;
			} else if (taken !== undefined) return undefined;
			else return at;
		}
	}

	private addFolders(folder: string): void {
		for (
			let current = folder;
			!this.folders.has(current);
			current = path.dirname(current)
		) {
			this.folders.add(current);
			const parent = path.dirname(current);
			if (parent === current) return;
			DraftFileReader.append(this.foldersIn, parent, current);
		}
	}

	private static append<T>(index: Map<string, T[]>, key: string, value: T) {
		const values = index.get(key);
		if (values === undefined) index.set(key, [value]);
		else values.push(value);
	}

	private static readOnly(): never {
		throw new Error("A draft of files is read-only.");
	}

	private static missing(filePath: string): Error {
		return fileSystemError(
			"ENOENT",
			`ENOENT: no such file or directory, '${filePath}'`
		);
	}
}
