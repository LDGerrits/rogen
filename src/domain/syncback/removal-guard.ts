import path from "path";
import { compareByCodePoint, groupBy } from "../../base/collections.js";
import {
	PathSet,
	isInside,
	selfAndAncestors,
	toNative,
	toPosix,
} from "../../base/path.js";
import { Result, ok, tryWithAsync } from "../../base/result.js";
import { joinedWithAnd } from "../../base/strings.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { instanceKey, isPlayerScriptContainer } from "../roblox/roblox.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { AddedPath } from "./added-instances.js";
import { MirrorPlan, Operation } from "./mirror-plan.js";
import {
	Copied,
	MirrorWorkspace,
	PlaceLayout,
	classNameOf,
} from "./mirror-workspace.js";
import { GITKEEP } from "./syncback-layout.js";

const CR = 13;

const MAX_KEYED_BYTES = 1 << 20;

interface Entry {
	readonly file: string;
	readonly foreign: boolean;
	readonly text?: string;
}

interface SurvivingCopy {
	readonly file: string;
	readonly text: string | undefined;
}

interface Kept {
	readonly instance: string;
	readonly foreign: boolean;
	readonly inPlace?: InPlace;
	readonly unsure?: boolean;
}

interface InPlace {
	readonly instance: string;
	readonly parent?: string;
	readonly isBelowValue?: boolean;
	readonly isUncertain?: boolean;
}

interface Script {
	readonly names: readonly string[];
	readonly name: string;
	readonly text: string | undefined;
}

interface RemovedScript {
	readonly file: string;
	readonly name: string;
	readonly text: string;
}

interface MovedOut {
	readonly names: readonly string[];
	readonly isSame: boolean;
}

/** What a file holds, however its lines end; Rojo writes a script's as `\n`. */
function textOf(bytes: Uint8Array): string | undefined {
	return bytes.length > MAX_KEYED_BYTES
		? undefined
		: Buffer.from(bytes.filter((byte) => byte !== CR)).toString("latin1");
}

const namedText = (file: string, text: string | undefined) =>
	`${path.basename(file)}\0${text}`;

const scriptKey = (name: string, text: string | undefined) =>
	`${name}\0${text}`;

const linesOf = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");

/** How alike two scripts are, or 0 when fewer than half the lines of `text` stay. */
function likeness(text: string, other: string): number {
	const lines = linesOf(text);
	const otherLines = linesOf(other);
	const held = new Set(otherLines);
	const shared = lines.filter((line) => held.has(line)).length;
	return shared * 2 < lines.length
		? 0
		: shared / Math.max(lines.length, otherLines.length, 1);
}

const lastOf = (names: readonly string[]) => names[names.length - 1];

const scriptOf = ({ names, bytes }: PlaceLayout["instances"][number]) => ({
	names,
	name: lastOf(names),
	text: textOf(bytes),
});

/** What a file makes that Rojo can't give children, by instance. */
type SingleFiles = ReadonlyMap<string, "module" | "value">;

function singleFileAbove(
	names: readonly string[],
	scripts: ReadonlySet<string>,
	singleFiles: SingleFiles
): string | undefined {
	for (let depth = names.length - 1; depth > 0; depth--) {
		const above = instanceKey(names.slice(0, depth));
		const kind = singleFiles.get(above);
		if (kind === "value" || (kind === "module" && scripts.has(above)))
			return above;
	}
	return undefined;
}

class ScriptFiles {
	private readonly used = new Set<Script>();
	private readonly named = new Set<Script>();
	private readonly namedOthers = new Set<PlaceLayout["others"][number]>();
	private readonly byKey: ReadonlyMap<string, readonly Script[]>;
	private readonly unfiled: readonly Script[];
	private readonly outside: readonly Script[];

	constructor(
		private readonly layout: PlaceLayout,
		private readonly singleFiles: SingleFiles,
		private readonly unaccounted: Map<string, number>
	) {
		const scripts = layout.instances.map(scriptOf);
		this.byKey = groupBy(scripts, ({ name, text }) =>
			scriptKey(name, text)
		);
		this.unfiled = scripts.filter(
			({ names }) => this.parentOf(names) !== undefined
		);
		this.outside = layout.outside.map(scriptOf);
	}

	holding(name: string, text: string): InPlace | undefined {
		return this.placed(this.exact(name, text));
	}

	changed(name: string, text: string): InPlace | undefined {
		return this.placed(this.below(name, text));
	}

	/**
	 * Where a service outside the project holds each removed script: the one with
	 * its code, else the most alike of its name, unless a script that the plan
	 * makes is more so.
	 */
	movedOut(
		removed: readonly RemovedScript[],
		made: readonly Script[]
	): ReadonlyMap<string, MovedOut> {
		const found = new Map<string, MovedOut>();
		const taken = new Set<Script>();
		const byText = groupBy(this.outside, ({ text }) => text);
		for (const isNamed of [true, false])
			for (const { file, name, text } of removed) {
				if (found.has(file)) continue;
				const same = byText
					.get(text)
					?.find(
						(script) =>
							!taken.has(script) &&
							(!isNamed || script.name === name)
					);
				if (!same) continue;
				taken.add(same);
				found.set(file, { names: same.names, isSame: true });
			}
		const byName = groupBy([...this.outside, ...made], ({ name }) => name);
		const pairs = removed
			.filter(({ file }) => !found.has(file))
			.flatMap(({ file, name, text }) =>
				(byName.get(name) ?? []).map((script) => ({
					file,
					script,
					alike: likeness(text, script.text ?? ""),
				}))
			)
			.filter(({ alike }) => alike > 0)
			.sort((a, b) => b.alike - a.alike);
		const settled = new Set<string>();
		for (const { file, script } of pairs) {
			if (settled.has(file) || taken.has(script)) continue;
			settled.add(file);
			taken.add(script);
			if (!made.includes(script))
				found.set(file, { names: script.names, isSame: false });
		}
		return found;
	}

	/**
	 * Rojo writes a table as `.csv`, a StringValue as `.txt`, and most other
	 * classes as an `.rbxm`, which doesn't say which.
	 */
	other(name: string, source: RojoFile, bytes: Uint8Array) {
		const className = classNameOf(source, bytes);
		const alike = this.layout.others.filter(
			(other) =>
				lastOf(other.names) === name &&
				(other.className === undefined
					? !source.isCsv && !source.isText
					: className === undefined ||
						className === other.className) &&
				!this.layout.scripts.has(instanceKey(other.names)) &&
				this.parentOf(other.names) !== undefined
		);
		const free = alike.filter((other) => !this.namedOthers.has(other));
		const found = free[0] ?? alike[0];
		if (!found) return undefined;
		this.namedOthers.add(found);
		return {
			...this.placed(found)!,
			isUncertain: className === undefined || !found.className,
		};
	}

	private placed(
		found: Pick<Script, "names"> | undefined
	): InPlace | undefined {
		if (!found) return undefined;
		const parent = this.parentOf(found.names);
		return {
			instance: instanceKey(found.names),
			parent,
			isBelowValue:
				parent !== undefined &&
				this.singleFiles.get(parent) === "value",
		};
	}

	private exact(name: string, text: string): Script | undefined {
		const key = scriptKey(name, text);
		const left = this.unaccounted.get(key) ?? 0;
		const found = this.byKey
			.get(key)
			?.find((script) => !this.used.has(script));
		if (left <= 0 || !found) return undefined;
		this.unaccounted.set(key, left - 1);
		this.used.add(found);
		return found;
	}

	private below(name: string, text: string): Script | undefined {
		const unfiled = this.unfiled.filter((script) => !this.used.has(script));
		const alike = [
			...unfiled.filter((script) => script.name === name),
			...unfiled.filter((script) => script.text === text),
		];
		const found = alike.find((script) => !this.named.has(script));
		if (found) this.named.add(found);
		return found ?? alike[0];
	}

	private parentOf(names: readonly string[]): string | undefined {
		return singleFileAbove(names, this.layout.scripts, this.singleFiles);
	}
}

function instanceNameOfFile(file: string, rules: SyncRules): string {
	const made = RojoFile.at(toPosix(file), rules);
	return made.isInit
		? path.posix.basename(path.posix.dirname(toPosix(file)))
		: made.instanceName;
}

/** The name routing gives each file, which its own name may mark with a route. */
function namesOf({
	layout,
	request,
}: MirrorWorkspace): (file: string) => string {
	const routed = new Map(
		layout.placed.map(({ source, instancePath }) => [
			toPosix(source),
			instancePath[instancePath.length - 1],
		])
	);
	return (file) =>
		routed.get(toPosix(file)) ??
		instanceNameOfFile(file, request.project.syncRules);
}

function formOfFile(file: string, rules: SyncRules): string {
	const name = path.posix.basename(toPosix(file));
	return RojoFile.at(toPosix(file), rules).isInit
		? name
		: name.slice(instanceNameOfFile(file, rules).length);
}

function grouped(
	items: Iterable<readonly [string, string]>
): [string, string[]][] {
	const groups = new Map<string, string[]>();
	for (const [key, item] of items)
		groups.set(key, [...(groups.get(key) ?? []), item]);
	return [...groups];
}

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
		const walked = await workspace.walk();
		const { place, names } = await this.placeContent(
			workspace,
			copied,
			walked
		);
		let surviving: Promise<SurvivingCopy[]> | undefined;
		const copiesOf = () =>
			(surviving ??= this.survivingCopies(
				plan.operations.filter(
					({ kind }) => kind === "remove" || kind === "write"
				),
				copied
			));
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
			.map((text) => names.get(text)!);
		const { syncRules } = workspace.request.project;
		const nameOf = namesOf(workspace);
		const isCode = (file: string) => {
			const { kind, isDataModule } = RojoFile.at(
				toPosix(file),
				syncRules
			);
			return kind === "script" || isDataModule;
		};
		const alike = (file: string) =>
			unwritten.some((held) => held.has(nameOf(file)));
		const formedLike = (file: string) =>
			`${instanceNameOfFile(file, syncRules)}\0${formOfFile(file, syncRules)}`;
		const created = new Set<string>();
		const createdNames = new Set<string>();
		const made: Script[] = [];
		for (const operation of plan.operations)
			if (
				operation.kind === "write" &&
				!(await this.fileSystemService.isFile(operation.file))
			) {
				created.add(formedLike(operation.file));
				createdNames.add(instanceNameOfFile(operation.file, syncRules));
				const { from = operation.file, file, bytes } = operation;
				const name = instanceNameOfFile(from, syncRules);
				if (RojoFile.at(toPosix(file), syncRules).kind === "script")
					made.push({ names: [name], name, text: textOf(bytes) });
			}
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
			(place.has(text) ||
				alike(file) ||
				created.has(formedLike(file)) ||
				(RojoFile.at(toPosix(file), syncRules).isDataModule &&
					createdNames.has(instanceNameOfFile(file, syncRules))));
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
		const removedName = (file: string) =>
			RojoFile.isInitMeta(path.basename(file))
				? path.basename(path.dirname(file))
				: nameOf(file);
		let spare: Map<string, number> | undefined;
		let scriptFiles: Result<ScriptFiles | undefined, Error> | undefined;
		const listed = async () =>
			(scriptFiles ??= await this.scriptFiles(
				plan,
				workspace,
				await copiesOf(),
				walked,
				new Set(found.map(({ entry }) => removedName(entry.file))),
				signal
			));
		const kept = new Map<string, Kept>();
		const changed: Entry[] = [];
		const others: Entry[] = [];
		const isOther = ({ file, foreign, text }: Entry) =>
			!foreign &&
			!isCode(file) &&
			!writtenFiles.has(namedText(file, text)) &&
			(RojoFile.isInitMeta(path.basename(file)) ||
				RojoFile.at(toPosix(file), syncRules).kind !== undefined);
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
				spare ??= this.spareCopies(place, await copiesOf());
				const left = spare.get(text)!;
				stays = left > 0;
				spare.set(text, left - 1);
			} else stays = alike(file);
			let inPlace: InPlace | undefined;
			let unsure = false;
			if (
				!stays &&
				!foreign &&
				text !== undefined &&
				text !== "" &&
				!written.has(text) &&
				!place.has(text)
			) {
				const files = await listed();
				if (files.isErr()) {
					stays = isCode(file);
					unsure = stays;
				} else {
					inPlace = files.value?.holding(nameOf(file), text);
					stays = inPlace !== undefined;
					if (!stays && isCode(file)) changed.push(entry);
				}
			}
			if (!stays && isOther(entry)) {
				unsure = (await listed()).isErr();
				stays = unsure;
				if (!stays) others.push(entry);
			}
			if (stays && !kept.has(file))
				kept.set(file, {
					instance: inPlace?.instance ?? removal.instance,
					foreign,
					inPlace,
					unsure,
				});
		}
		const known = scriptFiles?.unwrapOr(undefined);
		for (const [file, inPlace] of [
			...changed.map(
				({ file, text }) =>
					[file, known?.changed(nameOf(file), text!)] as const
			),
			...others.map(
				({ file, text = "" }) =>
					[
						file,
						known?.other(
							removedName(file),
							RojoFile.at(toPosix(file), syncRules),
							Buffer.from(text, "latin1")
						),
					] as const
			),
		])
			if (inPlace && !kept.has(file))
				kept.set(file, {
					instance: inPlace.instance,
					foreign: false,
					inPlace,
				});
		const gone = changed.filter(
			({ file }) =>
				!kept.has(file) &&
				RojoFile.at(toPosix(file), syncRules).kind === "script"
		);
		const moved = known?.movedOut(
			gone.map(({ file, text }) => ({
				file,
				name: nameOf(file),
				text: text!,
			})),
			made
		);
		const stillHeld = new Set([
			...(moved?.size ? await copiesOf() : []).map(({ text }) => text),
			...found.map(({ entry }) =>
				kept.has(entry.file) ? entry.text : ""
			),
		]);
		const movedOut = gone.flatMap(({ file, text }) => {
			const to = moved?.get(file);
			if (!to) return [];
			const old = toNative(file);
			const service = instanceKey(
				to.names.slice(0, isPlayerScriptContainer(to.names) ? 2 : 1)
			);
			return [
				{
					instance: instanceKey(to.names),
					reason:
						to.isSame && !stillHeld.has(text)
							? `the project has nothing there, so ${old} is removed and the code is only in the place. To keep it, move it back or give ${service} a route, then run syncback again`
							: `it looks like ${old}, which is removed, and the project has nothing there. If it is that script, move it back or give ${service} a route to keep it, then run syncback again`,
				},
			];
		});
		if (kept.size === 0)
			return movedOut.length === 0
				? plan
				: plan.withOperations(plan.operations, movedOut, [], []);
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
			([, { foreign, inPlace, unsure }]) =>
				!foreign && !inPlace?.parent && !unsure
		);
		const unread = [...kept].filter(([, { unsure }]) => unsure);
		const left = [...kept].filter(([, { foreign }]) => foreign);
		const inScripts = [...kept].filter(
			([, { inPlace }]) => inPlace?.parent
		);
		return plan.withOperations(
			operations,
			[
				...movedOut,
				...grouped(
					owned.map(([file, { instance }]) => [
						instance,
						toNative(file),
					])
				).map(([instance, files]) => ({
					instance,
					reason: `syncback couldn't place it, so its old ${files.length === 1 ? "file" : "files"} ${joinedWithAnd(files)} ${files.length === 1 ? "was" : "were"} kept`,
				})),
				...unread.map(([file, { instance }]) => ({
					instance,
					reason: `Rojo couldn't list the place, so syncback can't tell whether it was deleted or moved to where Rojo can't write it, and its file ${toNative(file)} was kept. If you deleted it in Studio, delete the file too`,
				})),
				...inScripts.map(([file, { instance, inPlace }]) => {
					const parent = inPlace!.parent;
					const [what, advice] = inPlace!.isBelowValue
						? [
								"a value or table",
								"move it somewhere else in Studio",
							]
						: [
								"a module",
								`make ${parent} a folder module (a folder holding init.luau) in the source`,
							];
					return {
						instance,
						reason: inPlace!.isUncertain
							? `it may be the instance of ${toNative(file)}, moved: its parent ${parent} is ${what} stored as a file, which Rojo can't give children, so the file was kept. If it moved, ${advice}, then run syncback again. If you deleted it in Studio, delete the file too`
							: `its new parent ${parent} is ${what} stored as a file, which Rojo can't give children, so its old file ${toNative(file)} was kept. ${advice[0].toUpperCase()}${advice.slice(1)}, then run syncback again`,
					};
				}),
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
		plan: MirrorPlan,
		workspace: MirrorWorkspace,
		surviving: readonly SurvivingCopy[],
		walked: Result<AddedPath[], Error>,
		removed: ReadonlySet<string>,
		signal: AbortSignal
	): Promise<Result<ScriptFiles | undefined, Error>> {
		const { syncRules } = workspace.request.project;
		const singleFiles = new Map<string, "module" | "value">();
		if (walked.isOk())
			for (const { path: at, folder } of walked.value) {
				const file = RojoFile.at(at, syncRules);
				if (folder || file.isInit) continue;
				if (file.kind === "script" || file.isDataModule)
					singleFiles.set(workspace.instanceAt(at), "module");
				else if (file.isText || file.isCsv)
					singleFiles.set(workspace.instanceAt(at), "value");
			}
		const read = await workspace.placeLayout(
			signal,
			(names, scripts) =>
				removed.has(lastOf(names)) ||
				singleFileAbove(names, scripts, singleFiles) !== undefined
		);
		if (read.isErr()) return read;
		const layout = read.value;
		if (!layout) return ok(undefined);
		const nameOf = namesOf(workspace);
		const unaccounted = new Map<string, number>();
		const count = (key: string, by: number) =>
			unaccounted.set(key, (unaccounted.get(key) ?? 0) + by);
		for (const { names, bytes } of layout.instances)
			count(scriptKey(lastOf(names), textOf(bytes)), 1);
		for (const operation of plan.operations)
			if (operation.kind === "write")
				count(
					scriptKey(nameOf(operation.file), textOf(operation.bytes)),
					-1
				);
		for (const { file, text } of surviving)
			count(scriptKey(nameOf(file), text), -1);
		return ok(new ScriptFiles(layout, singleFiles, unaccounted));
	}

	private async placeContent(
		workspace: MirrorWorkspace,
		copied: readonly Copied[],
		walked: Result<AddedPath[], Error>
	): Promise<{
		place: Map<string, number>;
		names: Map<string, Set<string>>;
	}> {
		const copies = new Set(copied.map(({ mirror }) => mirror));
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

	private spareCopies(
		place: ReadonlyMap<string, number>,
		surviving: readonly SurvivingCopy[]
	): Map<string, number> {
		const spare = new Map(place);
		for (const { text } of surviving)
			if (text !== undefined && spare.has(text))
				spare.set(text, Math.max(0, spare.get(text)! - 1));
		return spare;
	}

	private async survivingCopies(
		changed: readonly Operation[],
		copied: readonly Copied[]
	): Promise<SurvivingCopy[]> {
		const surviving: SurvivingCopy[] = [];
		const gone = new PathSet(changed.map(({ file }) => file));
		for (const { target } of copied) {
			const file = toNative(target);
			if ([...selfAndAncestors(file)].some((at) => gone.has(at)))
				continue;
			const bytes = await tryWithAsync(() =>
				this.fileSystemService.readFileBytes(file)
			);
			if (bytes.isOk())
				surviving.push({ file, text: textOf(bytes.value) });
		}
		return surviving;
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

	private async entryOf(
		file: string,
		workspace: MirrorWorkspace,
		removedByItself: boolean
	): Promise<Entry> {
		const foreign = workspace.isForeign(file, {
			readByRojo: removedByItself,
		});
		return {
			file,
			foreign,
			text: textOf(await this.fileSystemService.readFileBytes(file)),
		};
	}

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
