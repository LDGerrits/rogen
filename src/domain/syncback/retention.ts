import path from "path";
import { contains, toNative } from "../../base/path.js";
import {
	ChangeIntent,
	GoneIntent,
	Intent,
	MovedFile,
	Operation,
	isHold,
	sameBytes,
} from "./mirror-plan.js";
import { LeftBehind } from "./syncback.js";
import { GITKEEP } from "./syncback-layout.js";

export interface Disk {
	entriesOf(folder: string): readonly string[] | undefined;
	bytesOf(file: string): Uint8Array | undefined;
	isForeign(file: string): boolean;
}

export interface PlaceView {
	readonly held: ReadonlySet<string>;
	readonly copied: ReadonlySet<string>;
	readonly folders: ReadonlyMap<string, string>;
	readonly sourcePaths: readonly string[];
	readonly compiledPath?: string;
	instanceAt(at: string): string;
}

export interface Retention {
	readonly operations: readonly Operation[];
	readonly gitkeeps: readonly Operation[];
	readonly leftOut: readonly string[];
	readonly leftBehind: readonly LeftBehind[];
	readonly goneFolders: readonly string[];
}

interface Pruning {
	readonly prunes: readonly Operation[];
	readonly keeps: ReadonlyMap<string, string>;
	readonly leftOut: readonly string[];
	readonly goneFolders: readonly string[];
	readonly leftBehind: readonly LeftBehind[];
}

interface Listing {
	readonly listed: readonly Operation[];
	readonly pruning: Pruning;
}

const isFilling = ({ kind }: Operation) =>
	kind === "write" || kind === "folder";

const isRemoving = ({ kind }: Operation) =>
	kind === "remove" || kind === "prune";

function operationOf(intent: ChangeIntent): Operation {
	if (intent.kind !== "gone") return intent;
	const { folder, ...rest } = intent;
	return { ...rest, kind: folder ? "prune" : "remove" };
}

const isSame = (a: Operation, b: Operation) =>
	a.kind === b.kind &&
	a.file === b.file &&
	(a.kind !== "write" || (b.kind === "write" && sameBytes(a.bytes, b.bytes)));

function withoutRepeats(operations: readonly Operation[]): Operation[] {
	const seen: Operation[] = [];
	for (const operation of operations)
		if (!seen.some((other) => isSame(other, operation)))
			seen.push(operation);
	return seen;
}

const isCopy = (intent: ChangeIntent, place: PlaceView) =>
	intent.from !== undefined && place.copied.has(intent.from);

const isForeignGone = (intent: ChangeIntent, disk: Disk) =>
	intent.kind === "gone" && disk.isForeign(intent.file);

const isBelowSource = (folder: string, place: PlaceView) =>
	place.sourcePaths.some(
		(source) => contains(source, folder) && !contains(folder, source)
	);

function isEmptiedBy(
	removed: ReadonlySet<string>,
	folder: string,
	disk: Disk
): boolean {
	const names = disk.entriesOf(folder);
	return (
		names !== undefined &&
		names.every((name) => removed.has(path.join(folder, name)))
	);
}

const isCompiled = (folder: string, place: PlaceView) =>
	place.compiledPath !== undefined && contains(place.compiledPath, folder);

function pruningOf(
	gone: readonly GoneIntent[],
	carried: readonly string[],
	disk: Disk,
	place: PlaceView
): Pruning {
	const removed = new Set([...gone.map(({ file }) => file), ...carried]);
	const stillMounted = new Set(
		[...place.folders]
			.filter(([at]) => place.held.has(at))
			.map(([, target]) => target)
	);
	const emptiedBy = (folder: string) => isEmptiedBy(removed, folder, disk);
	const prunes: Operation[] = [];
	const leftOut: string[] = [];
	const goneFolders: string[] = [];
	for (const [at, target] of [...place.folders].sort(
		([a], [b]) => b.length - a.length
	)) {
		if (place.held.has(at) || stillMounted.has(target)) continue;
		const folder = toNative(target);
		const instance = place.instanceAt(at);
		if (isCompiled(folder, place)) {
			leftOut.push(instance);
			continue;
		}
		goneFolders.push(folder);
		if (!emptiedBy(folder)) continue;
		removed.add(folder);
		prunes.push({ kind: "prune", file: folder, instance, from: at });
	}
	const readAt = new Map<string, Set<string>>();
	const readsAt = (folder: string, at: string) =>
		readAt.set(folder, (readAt.get(folder) ?? new Set()).add(at));
	for (const [at, target] of place.folders) readsAt(toNative(target), at);
	const placeStillHolds = (folder: string) =>
		[...(readAt.get(folder) ?? [])].some((at) => place.held.has(at));
	const emptied: { file: string; instance: string; parent?: string }[] = [];
	for (const { file, from } of gone) {
		const parent = path.posix.dirname(from!);
		readsAt(path.dirname(file), parent);
		emptied.push({ file, instance: place.instanceAt(parent), parent });
	}
	for (const { file, from } of prunes)
		emptied.push({ file, instance: place.instanceAt(from!) });
	const keeps = new Map<string, string>();
	const leftBehind: LeftBehind[] = [];
	const standing = new Set<string>();
	for (const { file, instance, parent } of emptied) {
		for (
			let folder = path.dirname(file);
			!removed.has(folder) && isBelowSource(folder, place);
			folder = path.dirname(folder)
		) {
			if (!emptiedBy(folder)) {
				const rest = (disk.entriesOf(folder) ?? [])
					.filter((name) => !removed.has(path.join(folder, name)))
					.map((name) => path.join(folder, name));
				const files = rest.filter((entry) => disk.isForeign(entry));
				const stays =
					rest.length > 0 &&
					!placeStillHolds(folder) &&
					rest.every(
						(entry) =>
							disk.isForeign(entry) ||
							leftBehind.some(
								(known) => known.folder === entry
							) ||
							standing.has(entry)
					);
				if (!stays) break;
				standing.add(folder);
				if (
					files.length > 0 &&
					!leftBehind.some((known) => known.folder === folder)
				)
					leftBehind.push({
						folder,
						files: files.map((entry) => path.basename(entry)),
					});
				continue;
			}
			if (placeStillHolds(folder)) {
				keeps.set(folder, instance);
				break;
			}
			removed.add(folder);
			prunes.push({
				kind: "prune",
				file: folder,
				instance,
				...(parent !== undefined &&
					folder === path.dirname(file) && { from: parent }),
			});
		}
	}
	return { prunes, keeps, leftOut, leftBehind, goneFolders };
}

function movedFrom(
	moved: readonly MovedFile[],
	intents: readonly Intent[],
	disk: Disk
): string[] {
	const removals = intents.flatMap((intent) => {
		if (
			(intent.kind !== "gone" && intent.kind !== "kept") ||
			intent.from === undefined
		)
			return [];
		const bytes = disk.bytesOf(intent.file);
		return bytes !== undefined && bytes.length > 0
			? [{ file: intent.file, from: intent.from, bytes }]
			: [];
	});
	const folders = new Set<string>();
	for (const { from } of removals)
		for (
			let dir = path.posix.dirname(from);
			dir !== ".";
			dir = path.posix.dirname(dir)
		)
			folders.add(dir);
	for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
		const found = moved.map(({ rel, bytes }) =>
			removals.find(
				(removal) =>
					sameBytes(removal.bytes, bytes) &&
					(rel === undefined
						? path.posix.dirname(removal.from) === folder
						: path.posix.relative(folder, removal.from) === rel)
			)
		);
		if (found.includes(undefined)) continue;
		return found.map((removal) => removal!.file);
	}
	return [];
}

function listingOf(
	intents: readonly Intent[],
	disk: Disk,
	place: PlaceView
): Listing {
	const changes = intents.filter(
		(intent): intent is ChangeIntent => !isHold(intent)
	);
	const fills = changes.filter(
		({ kind }) => kind === "write" || kind === "folder"
	);
	const held = intents.flatMap((intent) =>
		intent.kind === "kept" ? [intent.file] : []
	);
	const staysInFolder = (file: string) =>
		disk.isForeign(file) &&
		(fills.some(({ file: filled }) =>
			filled.startsWith(`${path.dirname(file)}${path.sep}`)
		) ||
			held.some((kept) => contains(path.dirname(file), kept)));
	const pruning = pruningOf(
		changes.filter(
			(intent): intent is GoneIntent =>
				intent.kind === "gone" &&
				isCopy(intent, place) &&
				!isForeignGone(intent, disk)
		),
		changes
			.filter(
				(intent): intent is GoneIntent =>
					intent.kind === "gone" &&
					!intent.folder &&
					!isCopy(intent, place) &&
					!staysInFolder(intent.file)
			)
			.map(({ file }) => file),
		disk,
		place
	);
	const refused = intents.flatMap((intent) =>
		intent.kind === "refused" || intent.kind === "refusedMove"
			? [intent.instance]
			: []
	);
	const keptFiles = intents.flatMap((intent) =>
		intent.kind === "refusedMove"
			? movedFrom(intent.moved, intents, disk)
			: []
	);
	const isKept = (operation: Operation) =>
		isRemoving(operation) &&
		(refused.some(
			(key) =>
				operation.instance === key ||
				operation.instance.startsWith(`${key}/`)
		) ||
			keptFiles.some((at) => contains(operation.file, at)));
	const listed = withoutRepeats([
		...changes
			.filter(
				(intent) =>
					isCopy(intent, place) && !isForeignGone(intent, disk)
			)
			.map(operationOf),
		...pruning.prunes,
		...changes.filter((intent) => !isCopy(intent, place)).map(operationOf),
	]).filter((operation) => !isKept(operation));
	return { listed, pruning };
}

export function beforePlacement(
	intents: readonly Intent[],
	disk: Disk,
	place: PlaceView
): readonly Operation[] {
	return listingOf(intents, disk, place).listed;
}

export function retain(
	intents: readonly Intent[],
	disk: Disk,
	place: PlaceView
): Retention {
	const { listed, pruning } = listingOf(intents, disk, place);
	const fillsBelow = (folder: string) =>
		listed.some(
			(operation) =>
				isFilling(operation) &&
				operation.file.startsWith(`${folder}${path.sep}`)
		);
	// Rojo lists no removal of a folder it writes into, and never removes a
	// file it doesn't sync from a folder it keeps.
	const held = intents.flatMap((intent) =>
		intent.kind === "kept" ? [intent.file] : []
	);
	const holdsKept = (folder: string) =>
		held.some((file) => file !== folder && contains(folder, file));
	const remaining = listed.filter((operation) =>
		operation.kind === "prune"
			? !(
					fillsBelow(operation.file) ||
					holdsKept(operation.file) ||
					listed.some(
						(other) =>
							isFilling(other) && other.file === operation.file
					)
				)
			: operation.kind !== "remove" ||
				!(
					holdsKept(operation.file) ||
					(disk.isForeign(operation.file) &&
						(fillsBelow(path.dirname(operation.file)) ||
							held.some((file) =>
								contains(path.dirname(operation.file), file)
							)))
				)
	);
	const removed = new Set(
		remaining.filter(isRemoving).map(({ file }) => file)
	);
	// Rojo writes a .gitkeep into a folder it sees empty, but Rogen's folder
	// may still hold files Rojo doesn't sync.
	const operations = remaining.filter(
		({ kind, file }) =>
			kind !== "write" ||
			path.basename(file) !== GITKEEP ||
			disk.entriesOf(path.dirname(file)) === undefined ||
			isEmptiedBy(new Set([...removed, file]), path.dirname(file), disk)
	);
	const gitkeeps: Operation[] = [];
	for (const [folder, instance] of pruning.keeps)
		if (!fillsBelow(folder) && isEmptiedBy(removed, folder, disk))
			gitkeeps.push({
				kind: "write",
				file: path.join(folder, GITKEEP),
				instance,
				bytes: new Uint8Array(),
			});
	return {
		operations,
		gitkeeps: gitkeeps.filter(
			(gitkeep) => !operations.some((other) => isSame(other, gitkeep))
		),
		leftOut: pruning.leftOut,
		goneFolders: pruning.goneFolders,
		leftBehind: pruning.leftBehind.filter(
			({ folder }) =>
				!fillsBelow(folder) &&
				!operations.some(
					(operation) =>
						operation.kind === "prune" &&
						contains(operation.file, folder)
				)
		),
	};
}

export function foldersRead(
	intents: readonly Intent[],
	place: PlaceView
): string[] {
	const folders = new Set<string>();
	const climb = (file: string) => {
		for (
			let folder = path.dirname(file);
			isBelowSource(folder, place) && !folders.has(folder);
			folder = path.dirname(folder)
		)
			folders.add(folder);
	};
	for (const target of place.folders.values()) {
		folders.add(toNative(target));
		climb(toNative(target));
	}
	for (const intent of intents)
		if (intent.kind === "gone") climb(intent.file);
	return [...folders];
}
