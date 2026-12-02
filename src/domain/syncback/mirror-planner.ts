import path from "path";
import { IoError, UsageError, failureReason } from "../../base/errors.js";
import {
	PathSet,
	ancestors,
	contains,
	toNative,
	toPosix,
} from "../../base/path.js";
import { parse } from "../../base/jsonc.js";
import { isObject, isSameJson } from "../../base/objects.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	isDirectoryType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";
import { instanceKey } from "../roblox/roblox.js";
import { RojoFile } from "../rojo/rojo.js";
import { AddedInstance, AddedPath, addedInstances } from "./added-instances.js";
import { WrittenEntry, addedNode, isNodeFile } from "./added-node.js";
import { ConfigEdits } from "./config-edits.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { MetaRequest, featureMetas } from "./feature-metas.js";
import {
	Expected,
	HoldIntent,
	Intent,
	MirrorPlan,
	MovedFile,
	Operation,
	intentOf,
	isHold,
	bytesOf,
	sameBytes,
	withoutRemovedInside,
} from "./mirror-plan.js";
import { MirrorRun, MirrorWorkspace, inBatches } from "./mirror-workspace.js";
import { instanceNameOf } from "./reverse-router.js";
import { DraftRouting, Landing } from "./draft-routing.js";
import { GITKEEP } from "./syncback-layout.js";
import {
	Candidate,
	Candidates,
	Planned,
	ignoredReason,
	landingOf,
} from "./candidates.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { Choice, settle } from "./placements.js";
import {
	Disk,
	PlaceView,
	beforePlacement,
	foldersRead,
	retain,
} from "./retention.js";
import { renamedInstances } from "./renamed-instances.js";
import { RojoSyncback } from "./rojo-syncback.js";
import {
	CompiledChange,
	SyncbackChange,
	SyncbackRequest,
	UnplacedInstance,
} from "./syncback.js";
import { TreeChange } from "./tree-changes.js";
import { onlySerializedOverrides } from "./without-serialized-overrides.js";

const CR = 13;
const LF = 10;

const decoder = new TextDecoder();

const foldersOf = (at: string): string[] => {
	const names = at.split("/");
	return names
		.slice(1)
		.map((_, depth) => names.slice(0, depth + 1).join("/"));
};

const isBelowAny = (at: string, folders: ReadonlySet<string>) => {
	for (
		let slash = at.indexOf("/");
		slash >= 0;
		slash = at.indexOf("/", slash + 1)
	)
		if (folders.has(at.slice(0, slash))) return true;
	return false;
};

function withLineEndings(before: Uint8Array, next: Uint8Array): Uint8Array {
	const crlf = before.some(
		(byte, at) => byte === CR && before[at + 1] === LF
	);
	if (!crlf || next.includes(CR) || next.includes(0)) return next;
	const out: number[] = [];
	for (const byte of next) {
		if (byte === LF) out.push(CR);
		out.push(byte);
	}
	return Uint8Array.from(out);
}

type NoOperation = {
	readonly file: string;
	readonly instance: string;
} & ({ readonly kind: "same" } | { readonly kind: "saved" });

interface Placing extends Choice<Candidate> {
	readonly made: AddedInstance;
}

class MirrorPlanRun {
	private readonly request: SyncbackRequest;
	private readonly intents: Intent[] = [];
	private readonly unplaced: UnplacedInstance[];
	private readonly compiled: CompiledChange[] = [];
	private readonly expected: Expected[] = [];
	private readonly before = new Map<string, Uint8Array | undefined>();
	private readonly present: ReadonlySet<string>;
	private readonly copiedPaths: ReadonlySet<string>;
	private readonly place: PlaceView;
	private readonly mountedFiles: ReadonlySet<string>;
	private readonly edits: ConfigEdits;
	private readonly routing: DraftRouting;
	private readonly inPlace = new Map<
		string,
		{
			instance: string;
			operations: Operation[];
			landings: Landing[];
			made: AddedInstance & { files: string[][] };
			folders: string[];
		}
	>();

	constructor(
		private readonly workspace: MirrorWorkspace,
		private readonly run: MirrorRun,
		private readonly after: readonly AddedPath[],
		private readonly signal: AbortSignal,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.request = workspace.request;
		this.unplaced = [...run.skipped];
		this.present = new Set(after.map(({ path: at }) => at));
		this.copiedPaths = new Set(run.copied.map(({ mirror: at }) => at));
		this.mountedFiles = new Set(
			workspace.mirror.entries
				.filter(({ kind }) => kind === "file")
				.map(({ target }) => target)
		);
		this.place = this.placeView();
		this.edits = instantiationService.createInstance(
			ConfigEdits,
			workspace
		);
		this.routing = instantiationService.createInstance(
			DraftRouting,
			workspace.request,
			workspace.diagnostics
		);
	}

	private async onlyOverrides(at: string, file?: string): Promise<boolean> {
		return onlySerializedOverrides(
			file !== undefined && (await this.fileSystemService.isFile(file))
				? await this.fileSystemService.readFile(file)
				: undefined,
			await this.workspace.readText(at)
		);
	}

	private isCompiled(file: string): boolean {
		const { compiledPath } = this.request.project;
		return compiledPath !== undefined && contains(compiledPath, file);
	}

	private leftOut(
		file: string,
		instance: string,
		kind: CompiledChange["kind"]
	): boolean {
		if (!this.isCompiled(file)) return false;
		this.compiled.push({ instance, kind });
		return true;
	}

	private record(operation: Operation): void {
		this.intents.push(intentOf(operation));
	}

	private hold(hold: HoldIntent): void {
		this.intents.push(hold);
		this.unplaced.push({ instance: hold.instance, reason: hold.reason });
	}

	private placeView(): PlaceView {
		const { workspace, request } = this;
		const { mirror } = workspace;
		const held = new Set<string>();
		for (const { path: at } of this.after)
			for (const folder of [...foldersOf(at), at]) held.add(folder);
		const copiedFolders = new Set(
			mirror.entries
				.filter(({ kind }) => kind === "folder")
				.map(({ mirror: at }) => at)
		);
		for (const at of this.copiedPaths)
			for (const folder of foldersOf(at))
				if (isBelowAny(folder, copiedFolders))
					copiedFolders.add(folder);
		return {
			held,
			copied: this.copiedPaths,
			folders: new Map(
				[...copiedFolders].map((at) => [at, mirror.targetOf(at)!])
			),
			sourcePaths: request.project.sourcePaths,
			compiledPath: request.project.compiledPath,
			instanceAt: (at) => workspace.instanceAt(at),
			takesAnyFolder: [...request.project.routes.keys()].some(
				(key) =>
					key === DeclaredKeys.FALLBACK_ROUTE ||
					!DeclaredKeys.isName(key)
			),
		};
	}

	private async diskOf(): Promise<Disk> {
		const entries = new Map<string, readonly string[]>();
		const foreign = new Set<string>();
		for (const folder of foldersRead(this.intents, this.place)) {
			const read = await tryWithAsync(() =>
				this.fileSystemService.readDirectory(folder)
			);
			const found = read.isOk() ? read.value : [];
			entries.set(
				folder,
				found.map(([name]) => name)
			);
			for (const [name, type] of found) {
				const file = path.join(folder, name);
				if (!isDirectoryType(type) && this.isForeign(file, name))
					foreign.add(file);
			}
		}
		const bytes = new Map<string, Uint8Array | undefined>();
		for (const intent of this.intents)
			if (
				(intent.kind === "gone" || intent.kind === "kept") &&
				intent.from !== undefined &&
				!bytes.has(intent.file)
			)
				bytes.set(
					intent.file,
					await bytesOf(this.fileSystemService, intent.file)
				);
		return {
			entriesOf: (folder) => entries.get(folder),
			bytesOf: (file) => bytes.get(file),
			isForeign: (file) => foreign.has(file),
		};
	}

	/**
	 * Whether Rogen leaves a file alone: Rojo reads no instance from it, or a
	 * `globIgnorePaths` glob matches it. A route marker is Rogen's own.
	 */
	private isForeign(file: string, name: string): boolean {
		if (
			name === GITKEEP ||
			name.startsWith("@") ||
			RojoFile.metaStemOf(name) !== undefined
		)
			return false;
		const posix = toPosix(file);
		if (this.mountedFiles.has(posix)) return false;
		return (
			this.workspace.isIgnored(posix) ||
			RojoFile.at(posix, this.request.project.syncRules).kind ===
				undefined
		);
	}

	private async readBefore(files: readonly string[]): Promise<void> {
		for (const file of files)
			if (!this.before.has(file))
				this.before.set(
					file,
					await bytesOf(this.fileSystemService, file)
				);
	}

	private nodeAt(folder: string): readonly string[] | undefined {
		return this.workspace.mirror.nodeFolders.find(
			({ mirror: at }) => at === folder
		)?.node;
	}

	async make(): Promise<Result<MirrorPlan, Error>> {
		const { request } = this;
		for (const file of [
			request.project.file,
			path.resolve(request.cwd, request.input),
		])
			this.before.set(file, await bytesOf(this.fileSystemService, file));
		const compared = await this.compareCopies();
		if (compared.isErr()) return compared;
		const disk = await this.diskOf();
		const known = this.knownFolders();
		const { fresh, metaFiles } = await this.readAdded(known);
		this.signal.throwIfAborted();
		await this.writeFeatureMetas(metaFiles);
		const additions = await this.placeInstances(
			fresh,
			known,
			beforePlacement(this.intents, disk, this.place)
		);
		this.signal.throwIfAborted();
		const edited = await this.edits.editTree(additions);
		for (const operation of edited.operations) this.record(operation);
		this.unplaced.push(...edited.unplaced);
		const retained = retain(this.intents, disk, this.place);
		const operations = [...retained.operations, ...retained.gitkeeps];
		const movesRefused = this.intents.some(
			({ kind }) => kind === "refusedMove"
		);
		await this.readBefore([
			...this.intents.flatMap((intent) =>
				intent.kind === "kept"
					? movesRefused
						? [intent.file]
						: []
					: isHold(intent)
						? []
						: [intent.file]
			),
			...retained.gitkeeps.map(({ file }) => file),
		]);
		for (const instance of retained.leftOut)
			this.compiled.push({ instance, kind: "removed" });
		return ok(
			new MirrorPlan(
				request.project,
				this.unplaced,
				this.compiled,
				operations,
				this.before,
				this.expected,
				this.listed(operations),
				retained.leftBehind
			)
		);
	}

	private async compareCopies(): Promise<Result<void, Error>> {
		const { workspace, unplaced } = this;
		const { copied, started } = this.run;
		const claimed = new Map<string, number>();
		const copies: Operation[] = [];
		const mountedByThemselves = new Set(
			workspace.mirror.entries
				.filter(({ kind }) => kind === "file")
				.map(({ mirror }) => mirror)
		);
		const readByRojo = copied.filter(
			({ target, mirror }) =>
				mountedByThemselves.has(mirror) ||
				workspace.mirror.isInEmptyFolder(mirror) ||
				!workspace.isIgnored(target)
		);
		const compared = await inBatches(
			readByRojo,
			async (copy): Promise<Operation | NoOperation> => {
				const { mirror: at, target } = copy;
				const file = toNative(target);
				const instance = workspace.instanceAt(at);
				const there = this.present.has(at);
				if (there && (await workspace.isLeftAlone(copy, started)))
					return { kind: "same", file, instance };
				if (!this.isCompiled(file) && (await workspace.wasSaved(copy)))
					return { kind: "saved", file, instance };
				if (
					!there &&
					workspace.mirror.isInEmptyFolder(at) &&
					this.isForeign(file, path.basename(file))
				)
					return { kind: "same", file, instance };
				if (!there)
					return {
						kind: "remove",
						file,
						instance,
						from: at,
					};
				const read = await tryWithAsync(() =>
					this.fileSystemService.readFileBytes(file)
				);
				// A compiler may replace its output at any time, and syncback
				// never writes it.
				if (read.isErr() && this.isCompiled(file))
					return { kind: "same", file, instance };
				const original = read.unwrap();
				const written = await workspace.read(at);
				const rojoFile = RojoFile.at(
					target,
					this.request.project.syncRules
				);
				// Rojo builds a script's \r\n source as \n and reads JSON's line
				// endings as whitespace, but keeps the \r of a text or CSV file
				// in the place.
				const next =
					rojoFile.isText || rojoFile.isCsv
						? written
						: withLineEndings(original, written);
				return sameBytes(next, original) ||
					(this.isCompiled(file) &&
						onlySerializedOverrides(
							decoder.decode(original),
							decoder.decode(next)
						))
					? { kind: "same", file, instance }
					: {
							kind: "write",
							file,
							bytes: next,
							instance,
							from: at,
						};
			}
		);
		const saved = compared.find(({ kind }) => kind === "saved");
		if (saved)
			return err(
				new UsageError(
					`${saved.file} changed while syncback ran, so nothing was written.`,
					"Run syncback again."
				)
			);
		const clobbering = await this.clobberingInits(compared);
		const leftAlone = new Map(
			compared
				.filter(({ kind }) => kind === "same")
				.map(({ file, instance }) => [file, instance])
		);
		for (const operation of compared) {
			if (
				operation.kind === "same" ||
				operation.kind === "saved" ||
				clobbering.has(operation)
			)
				continue;
			if (
				this.leftOut(
					operation.file,
					operation.instance,
					operation.kind === "remove" ? "removed" : "changed"
				)
			)
				continue;
			const replaced =
				operation.kind === "remove" &&
				workspace.layout.fileReplacedBy(toPosix(operation.file));
			if (replaced) {
				this.hold({
					kind: "kept",
					instance: operation.instance,
					file: operation.file,
					from: operation.from!,
					reason: `${toNative(replaced)} would take its place, so ${operation.file} was kept; delete both by hand`,
				});
				continue;
			}
			const copy = leftAlone.get(operation.file);
			if (operation.kind === "remove" && copy !== undefined) {
				unplaced.push({
					instance: operation.instance,
					reason: `its file ${operation.file} is also ${copy}, which is still there, so the file was kept`,
				});
				continue;
			}
			const at = claimed.get(operation.file);
			if (at === undefined) {
				claimed.set(operation.file, copies.length);
				copies.push(operation);
				continue;
			}
			const first = copies[at];
			if (first.kind === "write" && operation.kind === "write") {
				if (!sameBytes(first.bytes, operation.bytes))
					unplaced.push({
						instance: operation.instance,
						reason: `its file ${operation.file} is also ${first.instance}, which was edited differently, and that change was kept`,
					});
			} else if (first.kind !== operation.kind) {
				const [edit, removal] =
					first.kind === "write"
						? [first, operation]
						: [operation, first];
				copies[at] = edit;
				unplaced.push({
					instance: removal.instance,
					reason: `its file ${removal.file} is also ${edit.instance}, which was edited, so the file was kept`,
				});
			}
		}
		for (const operation of copies) this.record(operation);
		return ok(undefined);
	}

	/**
	 * A child renamed `init` makes Rojo write its source over its parent's
	 * init file, and remove the child's file; both are kept.
	 */
	private async clobberingInits(
		compared: readonly (Operation | NoOperation)[]
	): Promise<ReadonlySet<Operation | NoOperation>> {
		const held = new Set<Operation | NoOperation>();
		for (const write of compared) {
			if (
				write.kind !== "write" ||
				!RojoFile.INIT_FILES.has(path.basename(write.file))
			)
				continue;
			for (const gone of compared) {
				if (
					gone.kind !== "remove" ||
					path.dirname(gone.file) !== path.dirname(write.file) ||
					!sameBytes(
						await bytesOf(this.fileSystemService, gone.file),
						write.bytes
					)
				)
					continue;
				held.add(write).add(gone);
				const instance = instanceKey([
					...write.instance.split("/"),
					RojoFile.INIT_NAME,
				]);
				const reason = `Rojo would write it as ${path.basename(write.file)}, the init script of ${write.instance}; rename it in Studio`;
				this.hold({
					kind: "kept",
					instance,
					file: write.file,
					from: write.from!,
					reason,
				});
				this.intents.push({
					kind: "kept",
					instance,
					file: gone.file,
					from: gone.from!,
					reason,
				});
			}
		}
		return held;
	}

	private isRouteTarget(instancePath: readonly string[]): boolean {
		return [...this.request.project.routes.values()].some((route) =>
			isSameJson(route.instancePath, instancePath)
		);
	}

	private knownFolders(): Set<string> {
		const { mirror } = this.workspace;
		const known = new Set<string>(mirror.folders);
		for (const at of this.copiedPaths)
			for (const folder of foldersOf(at)) known.add(folder);
		for (const entry of mirror.entries)
			if (entry.kind === "folder") known.add(entry.mirror);
		return known;
	}

	private async readAdded(known: Set<string>): Promise<{
		fresh: AddedPath[];
		metaFiles: MetaRequest<{ from: string; bytes: Uint8Array }>[];
	}> {
		const { workspace, unplaced } = this;
		const { mirror } = workspace;
		const existing = new Set(
			this.run.copied.map(({ mirror: at }) => workspace.instanceAt(at))
		);
		for (const folder of known)
			existing.add(instanceKey(mirror.instancePathOf(folder)));
		for (const at of mirror.folders)
			for (const folder of foldersOf(at)) known.add(folder);

		const fresh: AddedPath[] = [];
		const metaFiles: MetaRequest<{ from: string; bytes: Uint8Array }>[] =
			[];
		const takeAsFeatureMeta = async (
			at: string,
			parent: readonly string[]
		) => {
			const feature = workspace.layout.featureMaking(parent);
			const meta =
				feature && (await this.edits.featureMeta(feature.folder));
			if (await this.onlyOverrides(at, meta?.file)) return;
			metaFiles.push({
				instance: parent,
				edit: { from: at, bytes: await workspace.read(at) },
			});
		};
		const stillHeld = new Set(
			this.intents.flatMap((intent) =>
				intent.kind === "kept" ? foldersOf(intent.from) : []
			)
		);
		for (const added of this.after) {
			if (this.copiedPaths.has(added.path)) continue;
			if (
				path.posix.basename(added.path) === GITKEEP &&
				stillHeld.has(path.posix.dirname(added.path))
			)
				continue;
			const mirroredFolder = added.folder && known.has(added.path);
			if (mirroredFolder) continue;
			const target = mirror.targetOf(added.path);
			const names = added.path.split("/");
			if (target === undefined) {
				const name = names[names.length - 1];
				const folder = names.slice(0, -1).join("/");
				if (
					!added.folder &&
					name === GITKEEP &&
					known.has(folder) &&
					(this.request.project.compiledPath !== undefined ||
						this.isRouteTarget(mirror.instancePathOf(folder)))
				)
					continue;
				if (
					!added.folder &&
					(RojoFile.INIT_FILES.has(name) ||
						name === RojoFile.INIT_META) &&
					known.has(folder) &&
					this.nodeAt(folder) === undefined
				) {
					const parent = mirror.instancePathOf(folder);
					if (RojoFile.INIT_FILES.has(name))
						unplaced.push({
							instance: instanceKey([
								...parent,
								RojoFile.INIT_NAME,
							]),
							reason: `Rojo would write it as ${name}, the init script of ${instanceKey(parent)}; rename it in Studio`,
						});
					else await takeAsFeatureMeta(added.path, parent);
				} else fresh.push(added);
				continue;
			}
			if (this.inRoutedInitFolder(names, known)) {
				fresh.push(added);
				continue;
			}
			const file = toNative(target);
			const instance = workspace.instanceAt(added.path);
			if (workspace.isIgnored(target)) {
				if (!added.folder && workspace.isUnreadInstance(target))
					unplaced.push({ instance, reason: ignoredReason(file) });
				continue;
			}
			if (this.isCompiled(file)) {
				const folderInProject =
					added.folder &&
					(await this.fileSystemService.isDirectory(file));
				if (folderInProject) continue;
				if (!added.folder && names[names.length - 1] === GITKEEP) {
					if (
						!(await this.fileSystemService.isDirectory(
							path.dirname(file)
						))
					)
						this.compiled.push({
							instance: workspace.instanceAt(
								names.slice(0, -1).join("/")
							),
							kind: "added",
						});
					continue;
				}
				if (
					!added.folder &&
					(await this.onlyOverrides(added.path, file))
				)
					continue;
				this.leftOut(
					file,
					instance,
					existing.has(instance) ? "changed" : "added"
				);
				continue;
			}
			if (
				!added.folder &&
				names[names.length - 1] === RojoFile.INIT_META
			) {
				const parent = mirror.instancePathOf(
					names.slice(0, -1).join("/")
				);
				if (workspace.layout.featureMaking(parent)) {
					await takeAsFeatureMeta(added.path, parent);
					continue;
				}
			}
			await this.addInPlace(
				added,
				known,
				added.folder
					? { kind: "folder", file, instance, from: added.path }
					: {
							kind: "write",
							file,
							instance,
							from: added.path,
							bytes: await workspace.read(added.path),
						}
			);
		}
		return { fresh, metaFiles };
	}

	private async addInPlace(
		added: AddedPath,
		known: ReadonlySet<string>,
		operation: Operation
	): Promise<void> {
		const { mirror } = this.workspace;
		const names = added.path.split("/");
		const key = this.inPlaceKey(names, known);
		const unit = key.split("/");
		if (unit.length === 1) {
			this.record(operation);
			return;
		}
		const leaf = unit[unit.length - 1];
		const folder = added.folder || names.length > unit.length;
		const parent = mirror.instancePathOf(unit.slice(0, -1).join("/"));
		const made = {
			parent,
			parentFolder: unit.slice(0, -1).join("/"),
			name: folder ? leaf : instanceNameOf(leaf),
			folder,
			files: [],
		};
		const instance = instanceKey([...parent, made.name]);
		const held = this.inPlace.get(instance) ?? {
			instance,
			operations: [],
			landings: [],
			made,
			folders: [],
		};
		held.operations.push(operation);
		held.made.files.push(names.slice(unit.length - 1));
		if (added.folder) held.folders.push(added.path);
		const landing = landingOf(
			held.made,
			names.slice(unit.length - 1),
			operation.file,
			added.folder
		);
		if (landing) held.landings.push(landing);
		this.inPlace.set(instance, held);
	}

	private inPlaceKey(
		names: readonly string[],
		known: ReadonlySet<string>
	): string {
		let at = names.length - 1;
		while (at > 0 && !known.has(names.slice(0, at).join("/"))) at--;
		return names.slice(0, at + 1).join("/");
	}

	private inRoutedInitFolder(
		names: readonly string[],
		known: ReadonlySet<string>
	): boolean {
		const { mirror, layout } = this.workspace;
		for (let at = names.length - 1; at > 0; at--) {
			const folder = names.slice(0, at).join("/");
			if (known.has(folder))
				return layout.initLeavesItsFolder(
					mirror.instancePathOf(folder)
				);
		}
		return false;
	}

	/** Whether the place no longer holds the instance, so a meta needn't set it. */
	private isGone(instance: readonly string[]): boolean {
		const key = instanceKey(instance);
		const { mirror } = this.workspace;
		return ![...this.place.held].some(
			(at) => instanceKey(mirror.instancePathOf(at)) === key
		);
	}

	private async writeFeatureMetas(
		metaFiles: readonly MetaRequest<{ from: string; bytes: Uint8Array }>[]
	): Promise<void> {
		const { unplaced } = this;
		const compilerMakesFeatures =
			this.request.project.compiledPath !== undefined;
		const metas = featureMetas(
			this.workspace.layout,
			metaFiles,
			(a, b) => sameBytes(a.bytes, b.bytes),
			(instance) => this.isGone(instance)
		);
		for (const { folder, instance, edit } of metas.placed) {
			const key = instanceKey(instance);
			if (compilerMakesFeatures) {
				this.compiled.push({ instance: key, kind: "changed" });
				continue;
			}
			const keys = parse(decoder.decode(edit.bytes)).unwrapOr(undefined);
			if (!isObject(keys)) continue;
			for (const written of await this.edits.featureMetaWrites(
				folder,
				key,
				keys,
				edit.bytes
			))
				if ("reason" in written) unplaced.push(written);
				else this.record({ ...written, from: edit.from });
		}
		unplaced.push(
			...metas.unplaced,
			...metas.homeless.map(({ instance, edit }) => ({
				instance: instanceKey(instance),
				reason: changesClass(edit.bytes)
					? `its class changed in Studio, and no one folder holds this instance; set the class on its node in the tree of the config`
					: `a property or attribute changed in Studio, and no one folder holds this instance; set it on its node in the tree of the config`,
			}))
		);
	}

	private async placeInstances(
		fresh: readonly AddedPath[],
		known: ReadonlySet<string>,
		operations: readonly Operation[]
	): Promise<TreeChange[]> {
		const { workspace, unplaced } = this;
		const { mirror } = workspace;
		const compiled = this.request.project.compiledPath !== undefined;
		const { instances, strays } = addedInstances(
			fresh,
			(folder) => known.has(folder),
			(folder) => mirror.instancePathOf(folder)
		);
		for (const stray of strays)
			unplaced.push({
				instance: stray,
				reason: "no folder of the project holds its parent",
			});
		const folders = new Set(
			fresh.filter(({ folder }) => folder).map(({ path: at }) => at)
		);
		const additions: TreeChange[] = [];
		const gone = new PathSet(
			operations
				.filter(({ kind }) => kind === "remove" || kind === "prune")
				.map(({ file }) => file)
		);
		const renames = compiled
			? []
			: renamedInstances(
					instances,
					new Set(
						operations.flatMap(({ kind, from }) =>
							kind === "remove" && from !== undefined
								? [from]
								: []
						)
					),
					{
						sourceOf: (at) => workspace.mirror.targetOf(at),
						placed: workspace.layout.placed,
						isRemoved: (source) =>
							[
								toNative(source),
								...ancestors(toNative(source)),
							].some((at) => gone.has(at)),
					}
				);
		const planned: Planned = {
			written: operations
				.filter(({ kind }) => kind === "write")
				.map(({ file }) => file),
			removed: operations
				.filter(({ kind }) => kind === "remove")
				.map(({ file }) => file),
		};
		const candidates = this.instantiationService.createInstance(
			Candidates,
			workspace,
			folders,
			renames,
			planned
		);
		const choices: Placing[] = [];
		for (const held of this.inPlace.values())
			choices.push({
				instance: held.instance,
				made: held.made,
				...(await candidates.of(held.made, held)),
			});
		for (const instance of instances) {
			this.signal.throwIfAborted();
			const node = this.nodeAt(instance.parentFolder);
			if (node) {
				const addition = await this.nodeOf(instance, node, folders);
				if ("reason" in addition)
					this.hold({ kind: "refused", ...addition });
				else additions.push(addition);
				continue;
			}
			const name = instanceKey([...instance.parent, instance.name]);
			const found = await candidates.of(instance);
			if (compiled) {
				if (found.candidates.length > 0)
					this.compiled.push({ instance: name, kind: "added" });
				else
					this.hold({
						kind: "refused",
						instance: name,
						reason: found.reason,
					});
				continue;
			}
			choices.push({ instance: name, made: instance, ...found });
		}
		await this.choose(choices, operations);
		return additions;
	}

	private async choose(
		choices: readonly Placing[],
		operations: readonly Operation[]
	): Promise<void> {
		const { placed, refused } = await settle(choices, (chosen) => {
			this.signal.throwIfAborted();
			return this.routing.misses(operations, chosen);
		});
		for (const { choice, reason } of refused)
			this.hold({
				kind: "refusedMove",
				instance: choice.instance,
				moved: await this.movedOf(choice.made),
				reason,
			});
		for (const { candidate } of placed) {
			for (const operation of candidate.operations)
				this.record(operation);
			this.expected.push(
				...candidate.landings.filter(({ folder }) => !folder)
			);
		}
	}

	private async movedOf(made: AddedInstance): Promise<MovedFile[]> {
		const moved: MovedFile[] = [];
		for (const file of made.files) {
			const bytes = await this.workspace.read(
				`${made.parentFolder}/${file.join("/")}`
			);
			if (bytes.length > 0)
				moved.push({
					bytes,
					...(file.length > 1 && { rel: file.slice(1).join("/") }),
				});
		}
		return moved;
	}

	private async nodeOf(
		instance: AddedInstance,
		node: readonly string[],
		folders: ReadonlySet<string>
	): Promise<TreeChange | UnplacedInstance> {
		const entries: WrittenEntry[] = [];
		for (const file of instance.files) {
			const at = `${instance.parentFolder}/${file.join("/")}`;
			if (folders.has(at)) entries.push({ path: file });
			else if (isNodeFile(file[file.length - 1]))
				entries.push({
					path: file,
					text: await this.workspace.readText(at),
				});
			else break;
		}
		const made =
			entries.length === instance.files.length
				? addedNode(entries)
				: undefined;
		if (made)
			return {
				node,
				set: {},
				remove: [],
				added: [{ name: instance.name, node: made }],
			};
		const written = instance.folder
			? `the folder ${instance.name}`
			: instance.files.map((file) => file.join("/")).join(" and ");
		return {
			instance: instanceKey([...node, instance.name]),
			reason: `Rojo writes it as ${written}, but its parent ${instanceKey(node)} is a tree node with no $path; give it a $path, or create the file by hand`,
		};
	}

	private listed(operations: readonly Operation[]): SyncbackChange[] {
		const { workspace } = this;
		const { project } = this.request;
		const files = new Set<string>();
		const folders = new Set<string>();
		const byMirror = new Map<string, string[]>();
		for (const { from, file } of operations) {
			files.add(file);
			for (const dir of ancestors(file)) {
				if (folders.has(dir)) break;
				folders.add(dir);
			}
			if (from === undefined) continue;
			const at = byMirror.get(from);
			if (at) at.push(file);
			else byMirror.set(from, [file]);
		}
		const touched = (file: string) => files.has(file) || folders.has(file);
		const standsForPlan = (kind: SyncbackChange["kind"], file: string) =>
			kind === "remove" ? files.has(file) : touched(file);

		const listed: SyncbackChange[] = [];
		const seen = new Set<string>();
		const add = (kind: SyncbackChange["kind"], file: string) => {
			const key = `${kind} ${file}`;
			if (seen.has(key)) return;
			seen.add(key);
			listed.push({ kind, file });
		};

		let projectFile: SyncbackChange | undefined;
		for (const { kind, file } of RojoSyncback.listed(
			this.run.said,
			project.projectDir
		)) {
			if (file === workspace.file) {
				if (files.has(project.file))
					projectFile = { kind, file: project.file };
				continue;
			}
			const at = toPosix(path.relative(workspace.root, file));
			const target = workspace.mirror.targetOf(at);
			const mapped =
				byMirror.get(at) ??
				(target !== undefined && standsForPlan(kind, toNative(target))
					? [toNative(target)]
					: []);
			for (const one of mapped) add(kind, one);
		}

		const fromRojo = new Set(
			listed.map(({ kind, file }) => `${kind} ${file}`)
		);
		for (const { kind, file } of operations) {
			const asKind =
				kind === "remove" || kind === "prune" ? "remove" : "write";
			if (
				![...ancestors(file)].some((dir) =>
					fromRojo.has(`${asKind} ${dir}`)
				)
			)
				add(asKind, file);
		}
		const shown = withoutRemovedInside(listed);
		return projectFile
			? [
					projectFile,
					...shown.filter(({ file }) => file !== projectFile.file),
				]
			: shown;
	}
}

function changesClass(bytes: Uint8Array): boolean {
	const meta = parse(decoder.decode(bytes)).unwrapOr(undefined);
	return isObject(meta) && Object.hasOwn(meta, "className");
}

export class MirrorPlanner {
	constructor(
		private readonly workspace: MirrorWorkspace,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {}

	async plan(
		run: MirrorRun,
		signal: AbortSignal
	): Promise<Result<MirrorPlan, Error>> {
		const { workspace } = this;
		const { mirror, root } = workspace;
		const walked = await workspace.walk();
		const mountsNothing =
			mirror.folders.length === 0 && mirror.entries.length === 0;
		if (walked.isErr() && !(mountsNothing && isMissingPath(walked.error)))
			return err(
				new IoError(
					`${root}, where Rojo wrote the place's changes, could not be read: ${failureReason(walked.error)}.`,
					"Run syncback again."
				)
			);
		return this.instantiationService
			.createInstance(
				MirrorPlanRun,
				workspace,
				run,
				walked.isOk() ? walked.value : [],
				signal
			)
			.make();
	}
}
