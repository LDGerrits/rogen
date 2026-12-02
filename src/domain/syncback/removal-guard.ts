import path from "path";
import { compareByCodePoint } from "../../base/collections.js";
import { contains, isInside, toNative, toPosix } from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import { joinedWithAnd } from "../../base/strings.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { instanceKey } from "../roblox/roblox.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { MirrorPlan, Operation } from "./mirror-plan.js";
import { Copied, MirrorWorkspace, PlaceLayout } from "./mirror-workspace.js";
import { GITKEEP } from "./syncback-layout.js";

const CR = 13;

const MAX_KEYED_BYTES = 1 << 20;

interface Entry {
	readonly file: string;
	readonly foreign: boolean;
	/** What the file holds, when it is not too large to compare. */
	readonly text?: string;
}

interface Kept {
	readonly instance: string;
	readonly foreign: boolean;
	/** Where the place holds it: under a script that is a file in the tree. */
	readonly under?: { readonly instance: string; readonly parent: string };
}

/** What a file holds, however its lines end; Rojo writes a script's as `\n`. */
function textOf(bytes: Uint8Array): string | undefined {
	return bytes.length > MAX_KEYED_BYTES
		? undefined
		: Buffer.from(bytes.filter((byte) => byte !== CR)).toString("latin1");
}

const namedText = (file: string, text: string | undefined) =>
	`${path.basename(file)}\0${text}`;

const MIN_LINE = 4;

const MIN_SHARED = 2;

/** Lines that most scripts have, which say nothing of which script this is. */
const GENERIC = /^(local \w+ = \{\}|return \w+|return \{\}|end)$/;

const linesOf = (key: string): Set<string> =>
	new Set(
		key
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length >= MIN_LINE)
	);

/**
 * Whether most of a file's lines are in another, which edits and moves
 * leave, and some of them are its own and no boilerplate.
 */
function resembles(key: string, lines: ReadonlySet<string>): boolean {
	const own = linesOf(key);
	const shared = [...own].filter((line) => lines.has(line));
	return (
		shared.length >= MIN_SHARED &&
		shared.length * 5 >= own.size * 3 &&
		shared.some((line) => !GENERIC.test(line))
	);
}

/** What the place holds below scripts that the tree stores as one file. */
class ScriptFiles {
	constructor(
		private readonly layout: PlaceLayout | undefined,
		private readonly modules: ReadonlySet<string>,
		private readonly rules: SyncRules
	) {}

	/** Where the place holds the instance of a removed file, if below such a script. */
	holding(file: string): Kept["under"] {
		const name = instanceNameOfFile(file, this.rules);
		for (const names of this.layout?.instances ?? []) {
			if (names[names.length - 1] !== name) continue;
			for (let depth = names.length - 1; depth > 0; depth--) {
				const parent = instanceKey(names.slice(0, depth));
				if (
					this.layout!.scripts.has(parent) &&
					this.modules.has(parent)
				)
					return { instance: instanceKey(names), parent };
			}
		}
		return undefined;
	}
}

/** The name of the instance a file makes: a folder's init file makes the folder's. */
function instanceNameOfFile(file: string, rules: SyncRules): string {
	const made = RojoFile.at(toPosix(file), rules);
	return made.isInit
		? path.posix.basename(path.posix.dirname(toPosix(file)))
		: made.instanceName;
}

function grouped(
	items: Iterable<readonly [string, string]>
): [string, string[]][] {
	const groups = new Map<string, string[]>();
	for (const [key, item] of items)
		groups.set(key, [...(groups.get(key) ?? []), item]);
	return [...groups];
}

/**
 * The safety net under the planner, whatever it places: a file whose
 * instance is still in the place, but whose content the plan writes nowhere,
 * is not removed; nor is a file Rogen doesn't own removed from a folder that
 * stays, or from one whose instance moved.
 */
export class RemovalGuard {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async keep(
		plan: MirrorPlan,
		workspace: MirrorWorkspace,
		copied: readonly Copied[],
		signal: AbortSignal
	): Promise<MirrorPlan> {
		const removals = plan.operations.filter(
			({ kind }) => kind === "remove"
		);
		if (removals.length === 0) return plan;
		const { place, names } = await this.placeContent(workspace, copied);
		const written = new Set<string | undefined>();
		const writtenFiles = new Set<string>();
		for (const operation of plan.operations)
			if (operation.kind === "write") {
				const text = textOf(operation.bytes);
				written.add(text);
				writtenFiles.add(namedText(operation.file, text));
			}
		const unwritten = [...place.keys()]
			.filter((text) => !written.has(text))
			.map((text) => ({ lines: linesOf(text), names: names.get(text)! }));
		const { syncRules } = workspace.request.project;
		const nameOf = (file: string) => instanceNameOfFile(file, syncRules);
		const unwrittenNames = new Set(
			unwritten.flatMap(({ names: held }) => [...held])
		);
		const alike = (text: string, file: string) =>
			RojoFile.at(toPosix(file), syncRules).isDataModule
				? unwrittenNames.has(nameOf(file))
				: unwritten.some(
						({ lines, names: held }) =>
							held.has(nameOf(file)) && resembles(text, lines)
					);
		const found: { removal: Operation; entry: Entry }[] = [];
		for (const removal of removals)
			for (const entry of await this.entriesOf(removal.file, workspace))
				found.push({ removal, entry });
		const holders = plan.operations.filter(
			({ kind }) => kind === "remove" || kind === "prune"
		);
		const isMoved = ({ file, foreign, text }: Entry) =>
			!foreign &&
			text !== undefined &&
			text !== "" &&
			(place.has(text) || alike(text, file));
		const movedFolders = new Map<string, boolean>();
		const hasMoved = (folder: string) => {
			if (!movedFolders.has(folder))
				movedFolders.set(
					folder,
					found.some(
						({ entry }) =>
							isInside(entry.file, folder) && isMoved(entry)
					)
				);
			return movedFolders.get(folder)!;
		};
		let spare: Map<string, number> | undefined;
		let scriptFiles: ScriptFiles | undefined;
		const kept = new Map<string, Kept>();
		for (const { removal, entry } of found) {
			const { file, foreign, text } = entry;
			let stays: boolean;
			if (foreign) {
				const covers = holders.filter(
					(holder) =>
						(holder !== removal || file !== removal.file) &&
						isInside(file, holder.file)
				);
				stays =
					!writtenFiles.has(namedText(file, text)) &&
					(covers.length === 0 ||
						covers.some(({ file: folder }) => hasMoved(folder)));
			} else if (text === undefined || text === "" || written.has(text))
				stays = false;
			else if (place.has(text)) {
				spare ??= await this.spareCopies(place, removals, copied);
				const left = spare.get(text)!;
				stays = left > 0;
				spare.set(text, left - 1);
			} else stays = alike(text, file);
			let under: Kept["under"];
			if (
				!stays &&
				!foreign &&
				text !== undefined &&
				text !== "" &&
				!written.has(text) &&
				!place.has(text)
			) {
				scriptFiles ??= await this.scriptFiles(workspace, signal);
				under = scriptFiles.holding(file);
				stays = under !== undefined;
			}
			if (stays && !kept.has(file))
				kept.set(file, {
					instance: under?.instance ?? removal.instance,
					foreign,
					under,
				});
		}
		if (kept.size === 0) return plan;
		const within = (folder: string) =>
			[...kept.keys()].some((file) => isInside(file, folder));
		const operations: Operation[] = [];
		for (const operation of plan.operations) {
			if (operation.kind === "remove")
				for (const file of await this.leaving(
					operation.file,
					within,
					kept
				))
					operations.push({
						kind: "remove",
						file,
						instance: operation.instance,
					});
			else if (
				operation.kind === "prune"
					? !within(operation.file)
					: !(
							operation.kind === "write" &&
							path.basename(operation.file) === GITKEEP &&
							within(path.dirname(operation.file))
						)
			)
				operations.push(operation);
		}
		const owned = [...kept].filter(
			([, { foreign, under }]) => !foreign && !under
		);
		const left = [...kept].filter(([, { foreign }]) => foreign);
		const inScripts = [...kept].filter(([, { under }]) => under);
		return plan.withOperations(
			operations,
			[
				...grouped(
					owned.map(([file, { instance }]) => [
						instance,
						toNative(file),
					])
				).map(([instance, files]) => ({
					instance,
					reason: `syncback couldn't place it, so its old ${files.length === 1 ? "file" : "files"} ${joinedWithAnd(files)} ${files.length === 1 ? "was" : "were"} kept`,
				})),
				...inScripts.map(([file, { instance, under }]) => ({
					instance,
					reason: `its new parent ${under!.parent} is a module stored as a file, which Rojo can't give children, so its old file ${toNative(file)} was kept. Make ${under!.parent} a folder module (a folder holding init.luau) in the source, then run syncback again`,
				})),
			],
			grouped(
				left
					.map(
						([file]) =>
							[path.dirname(file), path.basename(file)] as const
					)
					.sort(([a], [b]) => compareByCodePoint(a, b))
			).map(([folder, files]) => ({ folder, files })),
			[...kept.keys()]
		);
	}

	private async scriptFiles(
		workspace: MirrorWorkspace,
		signal: AbortSignal
	): Promise<ScriptFiles> {
		const layout = await workspace.placeLayout(signal);
		const walked = await workspace.walk();
		const { syncRules } = workspace.request.project;
		const modules = new Set<string>();
		if (layout && walked.isOk())
			for (const { path: at, folder } of walked.value) {
				const file = RojoFile.at(at, syncRules);
				if (
					!folder &&
					!file.isInit &&
					(file.kind === "script" || file.isDataModule)
				)
					modules.add(workspace.instanceAt(at));
			}
		return new ScriptFiles(layout, modules, syncRules);
	}

	private async placeContent(
		workspace: MirrorWorkspace,
		copied: readonly Copied[]
	): Promise<{
		place: Map<string, number>;
		names: Map<string, Set<string>>;
	}> {
		const copies = new Set(copied.map(({ mirror }) => mirror));
		const walked = await workspace.walk();
		const place = new Map<string, number>();
		const names = new Map<string, Set<string>>();
		if (walked.isErr()) return { place, names };
		const { syncRules } = workspace.request.project;
		for (const added of walked.value) {
			if (added.folder || copies.has(added.path)) continue;
			const text = textOf(await workspace.read(added.path));
			if (text === undefined || text === "") continue;
			place.set(text, (place.get(text) ?? 0) + 1);
			names.set(
				text,
				(names.get(text) ?? new Set()).add(
					instanceNameOfFile(added.path, syncRules)
				)
			);
		}
		return { place, names };
	}

	/**
	 * The copies of each content in the place that no file staying in the tree
	 * holds already: when the plan refuses a script's move, the script's file
	 * stays, and another removed file with the same content is not what the
	 * place moved.
	 */
	private async spareCopies(
		place: ReadonlyMap<string, number>,
		removals: readonly Operation[],
		copied: readonly Copied[]
	): Promise<Map<string, number>> {
		const spare = new Map(place);
		for (const { target } of copied) {
			const file = toNative(target);
			if (removals.some((removal) => contains(removal.file, file)))
				continue;
			const bytes = await tryWithAsync(() =>
				this.fileSystemService.readFileBytes(file)
			);
			const text = bytes.isOk() ? textOf(bytes.value) : undefined;
			if (text !== undefined && spare.has(text))
				spare.set(text, Math.max(0, spare.get(text)! - 1));
		}
		return spare;
	}

	private async entriesOf(
		file: string,
		workspace: MirrorWorkspace,
		removedByItself = true
	): Promise<Entry[]> {
		if (!(await this.fileSystemService.isDirectory(file)))
			return (await this.fileSystemService.isFile(file))
				? [await this.entryOf(file, workspace, removedByItself)]
				: [];
		const entries: Entry[] = [];
		for (const [name, type] of await this.fileSystemService.readDirectory(
			file
		)) {
			const at = path.join(file, name);
			if (isDirectoryType(type) && !(type & FileType.SymbolicLink))
				entries.push(...(await this.entriesOf(at, workspace, false)));
			else entries.push(await this.entryOf(at, workspace, false));
		}
		return entries;
	}

	/** A file the plan removes by itself was read by Rojo, whatever a glob says. */
	private async entryOf(
		file: string,
		workspace: MirrorWorkspace,
		removedByItself: boolean
	): Promise<Entry> {
		const name = path.basename(file);
		const posix = toPosix(file);
		const foreign =
			name !== GITKEEP &&
			!name.startsWith("@") &&
			RojoFile.metaStemOf(name) === undefined &&
			((!removedByItself && workspace.isIgnored(posix)) ||
				RojoFile.at(posix, workspace.request.project.syncRules).kind ===
					undefined);
		return {
			file,
			foreign,
			text: textOf(await this.fileSystemService.readFileBytes(file)),
		};
	}

	/** What to remove of `target`: all of it, or what holds no kept file. */
	private async leaving(
		target: string,
		within: (folder: string) => boolean,
		kept: ReadonlyMap<string, Kept>
	): Promise<string[]> {
		if (kept.has(target)) return [];
		if (!within(target)) return [target];
		const files: string[] = [];
		for (const [name] of await this.fileSystemService.readDirectory(target))
			files.push(
				...(await this.leaving(path.join(target, name), within, kept))
			);
		return files;
	}
}
