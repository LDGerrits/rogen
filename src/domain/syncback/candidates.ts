import path from "path";
import {
	PathSet,
	containsPosix,
	samePath,
	toNative,
	toPosix,
} from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { instanceKey } from "../roblox/roblox.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { AddedInstance } from "./added-instances.js";
import { Landing, Proposal } from "./draft-routing.js";
import { Operation, bytesOf, sameBytes } from "./mirror-plan.js";
import { MirrorWorkspace } from "./mirror-workspace.js";
import { RenamedInstance, markOf, withMark } from "./renamed-instances.js";
import {
	Mark,
	NewHome,
	ReverseRouter,
	instancePathIn,
} from "./reverse-router.js";
import { sameAsLuau } from "./luau-table.js";
import { GITKEEP, SyncbackLayout } from "./syncback-layout.js";

export type CandidateSource = "rojo" | "rename" | "sibling" | "route" | "mark";

export interface Candidate extends Proposal {
	readonly source: CandidateSource;
}

export interface WrittenInPlace extends Proposal {
	readonly folders: readonly string[];
}

export interface Planned {
	readonly written: readonly string[];
	readonly removed: readonly string[];
}

export const ignoredReason = (file: string) =>
	`${file} matches an ignore glob of the project, so it is left alone`;

function instanceOf(
	instance: AddedInstance,
	file: readonly string[]
): readonly string[] | undefined {
	const name = file[file.length - 1];
	if (
		RojoFile.metaStemOf(name) !== undefined ||
		new RojoFile(name, SyncRules.DEFAULT).kind === undefined
	)
		return undefined;
	if (!instance.folder) return [...instance.parent, instance.name];
	return instancePathIn([...instance.parent, ...file.slice(0, -1)], name);
}

export function landingOf(
	instance: AddedInstance,
	file: readonly string[],
	to: string,
	folder: boolean
): Landing | undefined {
	const leaf = file[file.length - 1];
	if (folder || leaf === GITKEEP || leaf === RojoFile.INIT_META)
		return {
			file: folder ? to : path.dirname(to),
			instance: [
				...instance.parent,
				...(instance.folder ? (folder ? file : file.slice(0, -1)) : []),
			],
			folder: true,
		};
	const made = instanceOf(instance, file);
	return made && { file: to, instance: made };
}

export class Candidates {
	private readonly router: ReverseRouter;
	private readonly renames: ReadonlyMap<AddedInstance, RenamedInstance>;

	private readonly removed: PathSet;

	constructor(
		private readonly workspace: MirrorWorkspace,
		private readonly addedFolders: ReadonlySet<string>,
		renames: readonly RenamedInstance[],
		private readonly planned: Planned,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {
		this.router = new ReverseRouter(workspace.layout);
		this.renames = new Map(
			renames.map((rename) => [rename.instance, rename])
		);
		this.removed = new PathSet(planned.removed);
	}

	async of(
		made: AddedInstance,
		inPlace?: WrittenInPlace
	): Promise<{ readonly candidates: Candidate[]; readonly reason: string }> {
		const { removed } = this;
		const rename = this.renames.get(made);
		const renamed =
			!inPlace && rename && (await this.renameFits(rename, removed))
				? [await this.renamedCandidate(rename)]
				: [];
		const sibling = inPlace ? undefined : await this.siblingRenamed(made);
		const routed = await this.routedCandidates(
			made,
			inPlace
				? new Set([...this.addedFolders, ...inPlace.folders])
				: this.addedFolders,
			removed
		);
		const rojo: Candidate[] = inPlace
			? [
					{
						source: "rojo",
						operations: inPlace.operations,
						landings: inPlace.landings,
					},
				]
			: [];
		return {
			candidates: [
				...rojo,
				...renamed,
				...(sibling ? [sibling] : []),
				...routed.candidates,
			],
			reason: routed.reason,
		};
	}

	/**
	 * A file instance renamed in Studio stays where its old file was, in the
	 * old file's folder and form: a `(group)` folder, a `^` or a route mark.
	 */
	private async siblingRenamed(
		instance: AddedInstance
	): Promise<Candidate | undefined> {
		const { parent } = instance;
		const [file] = instance.files;
		if (instance.folder || instance.files.length !== 1) return undefined;
		const olds = this.workspace.layout.placed.filter(
			(old) =>
				old.instancePath.length === parent.length + 1 &&
				parent.every((name, at) => old.instancePath[at] === name) &&
				old.instancePath[parent.length] !== instance.name &&
				!SyncbackLayout.makesItsFolder(old) &&
				this.removed.has(toNative(old.source))
		);
		const forms = new Set(
			olds.map(
				(old) =>
					`${path.posix.dirname(old.source)}\0${old.hoisted === true}\0${markOf(old)}`
			)
		);
		if (forms.size !== 1) return undefined;
		const [old] = olds;
		const leaf = file[file.length - 1];
		const to = toNative(
			path.posix.join(
				path.posix.dirname(old.source),
				`${old.hoisted ? "^" : ""}${withMark(leaf, markOf(old))}`
			)
		);
		if (
			(!this.removed.has(to) &&
				(await this.fileSystemService.exists(to))) ||
			this.workspace.isIgnored(toPosix(to))
		)
			return undefined;
		const at = `${instance.parentFolder}/${file.join("/")}`;
		const landing = landingOf(instance, file, to, false);
		if (landing === undefined) return undefined;
		return {
			source: "sibling",
			operations: [
				{
					kind: "write",
					file: to,
					instance: instanceKey([...parent, instance.name]),
					from: at,
					bytes: await this.workspace.read(at),
				},
			],
			landings: [landing],
		};
	}

	private async renameFits(
		{ instance, folder, files, renamed }: RenamedInstance,
		removed: PathSet
	): Promise<boolean> {
		if (
			this.workspace.layout.holdsMount(folder) ||
			(!samePath(renamed, folder) &&
				(await this.fileSystemService.exists(toNative(renamed))))
		)
			return false;
		for (const [key, { target, keep }] of files) {
			const to = toNative(target);
			if (
				this.workspace.isIgnored(target) ||
				(!removed.has(to) &&
					(await this.fileSystemService.exists(to))) ||
				(keep !== undefined &&
					(await this.isEdited(
						keep,
						`${instance.parentFolder}/${key}`
					)))
			)
				return false;
		}
		return true;
	}

	/**
	 * Whether the place changed a JSON data module that the rename keeps as
	 * the file it was, which would lose the change: Rojo can't write it back.
	 */
	private async isEdited(old: string, written: string): Promise<boolean> {
		if (path.posix.extname(old) !== ".json") return false;
		const data = await tryWithAsync(async () =>
			JSON.parse(await this.fileSystemService.readFile(toNative(old)))
		);
		return (
			data.isOk() &&
			sameAsLuau(data.value, await this.workspace.readText(written)) ===
				false
		);
	}

	private async renamedCandidate({
		instance,
		folder,
		renamed,
		files,
		kept,
	}: RenamedInstance): Promise<Candidate> {
		const { addedFolders: folders, planned } = this;
		const name = instanceKey([...instance.parent, instance.name]);
		const operations: Operation[] = [];
		const landings: Landing[] = [];
		for (const [key, { target, keep }] of files) {
			const file = key.split("/");
			const at = `${instance.parentFolder}/${key}`;
			const to = toNative(target);
			const landing = landingOf(instance, file, to, folders.has(at));
			if (landing) landings.push(landing);
			if (folders.has(at)) {
				operations.push({
					kind: "folder",
					file: to,
					instance: name,
					from: at,
				});
				continue;
			}
			operations.push({
				kind: "write",
				file: to,
				instance: name,
				from: at,
				bytes:
					keep === undefined
						? await this.workspace.read(at)
						: await this.fileSystemService.readFileBytes(
								toNative(keep)
							),
			});
		}
		const sources = new Set(
			this.workspace.layout.placed.map(({ source }) => source)
		);
		const written = new Set(
			[
				...planned.written,
				...operations
					.filter(({ kind }) => kind === "write")
					.map(({ file }) => file),
			].map(toPosix)
		);
		const removed = new Set(planned.removed.map(toPosix));
		const carried = new Set(
			[...this.renames.values()]
				.filter((other) => other.folder === folder)
				.flatMap((other) =>
					[...other.files.values()].map(({ target }) => target)
				)
		);
		const holds = (dir: string, own: boolean) =>
			[...sources].some(
				(source) =>
					containsPosix(dir, source) && kept.includes(source) !== own
			);
		const dirs: string[] = [];
		const walk = async (dir: string): Promise<void> => {
			const mixed = holds(dir, false);
			if (!mixed) dirs.push(dir);
			const entries = await tryWithAsync(() =>
				this.fileSystemService.readDirectory(toNative(dir))
			);
			if (entries.isErr()) return;
			for (const [entry, type] of entries.value) {
				const at = path.posix.join(dir, entry);
				if (isDirectoryType(type)) {
					if (!mixed || holds(at, true)) await walk(at);
					continue;
				}
				if (mixed || sources.has(at) || written.has(at)) continue;
				const to = path.posix.join(
					renamed,
					path.posix.relative(folder, at)
				);
				if (carried.has(to)) continue;
				operations.push({
					kind: "write",
					file: toNative(to),
					instance: name,
					bytes: await this.fileSystemService.readFileBytes(
						toNative(at)
					),
				});
				if (!removed.has(at))
					operations.push({
						kind: "remove",
						file: toNative(at),
						instance: name,
					});
			}
		};
		await walk(folder);
		for (const dir of dirs.reverse())
			operations.push({
				kind: "prune",
				file: toNative(dir),
				instance: name,
			});
		return { source: "rename", operations, landings };
	}

	private async routedCandidates(
		instance: AddedInstance,
		folders: ReadonlySet<string>,
		removed: PathSet
	): Promise<{ readonly candidates: Candidate[]; readonly reason: string }> {
		const { router } = this;
		const name = instanceKey([...instance.parent, instance.name]);
		const placement = router.place(
			instance,
			await this.vanishedFrom(instance, folders)
		);
		if (placement.kind === "conflict") {
			const [only] = instance.files;
			const model =
				instance.files.length === 1 &&
				new RojoFile(only[only.length - 1], SyncRules.DEFAULT).kind ===
					"model";
			return {
				candidates: [],
				reason: model
					? `Rojo writes it as the model file ${only.join("/")}, and ${placement.reason}; rename its children in Studio`
					: placement.reason,
			};
		}
		const { home } = placement;
		const homes: { home: NewHome; source: CandidateSource }[] = [
			{ home, source: "route" },
			...(home.mark || home.contents
				? []
				: router.marksFor(instance.parent).map((mark: Mark) => ({
						home: { ...home, mark },
						source: "mark" as const,
					}))),
		];
		const candidates: Candidate[] = [];
		for (const { home: each, source } of homes) {
			const targets = instance.files.map((file) => ({
				file,
				at: `${instance.parentFolder}/${file.join("/")}`,
				to: path.join(
					toNative(each.dir),
					...router.destination(instance, file, each)
				),
			}));
			const forbidden = await this.forbidden(
				targets.map(({ to }) => to),
				removed
			);
			if (forbidden !== undefined)
				return { candidates, reason: forbidden };
			const operations: Operation[] = [];
			const landings: Landing[] = [];
			for (const { file, at, to } of targets) {
				const landing = landingOf(instance, file, to, folders.has(at));
				const isRoutingFolder = to === toNative(each.dir);
				if (landing && !isRoutingFolder) landings.push(landing);
				operations.push(
					folders.has(at)
						? { kind: "folder", file: to, instance: name, from: at }
						: {
								kind: "write",
								file: to,
								instance: name,
								from: at,
								bytes: await this.workspace.read(at),
							}
				);
			}
			operations.push(
				...(await this.carriedFiles(instance, each, operations))
			);
			candidates.push({ source, operations, landings });
		}
		return { candidates, reason: "routing places it nowhere" };
	}

	/**
	 * The source path that held the siblings of a feature which the place no
	 * longer has, when it held all their files and the feature has files of
	 * theirs: a renamed feature stays there.
	 */
	private async vanishedFrom(
		instance: AddedInstance,
		folders: ReadonlySet<string>
	): Promise<string | undefined> {
		const { layout } = this.workspace;
		const { parent } = instance;
		const siblings = layout.placed.filter(
			({ instancePath }) =>
				instancePath.length > parent.length &&
				parent.every((name, at) => instancePath[at] === name) &&
				instancePath[parent.length] !== instance.name
		);
		const gone = new Set(
			siblings
				.filter(({ source }) => this.removed.has(toNative(source)))
				.map(({ instancePath }) => instancePath[parent.length])
		);
		const olds = siblings.filter(({ instancePath }) =>
			gone.has(instancePath[parent.length])
		);
		const roots = new Set(olds.map(({ source }) => layout.rootOf(source)));
		if (!instance.folder || roots.size !== 1) return undefined;
		const before = await this.bytesOfFiles(
			olds.map(({ source }) => source)
		);
		for (const file of instance.files) {
			const at = `${instance.parentFolder}/${file.join("/")}`;
			if (folders.has(at)) continue;
			const bytes = await this.workspace.read(at);
			if (bytes.length > 0 && before.some((old) => sameBytes(old, bytes)))
				return [...roots][0];
		}
		return undefined;
	}

	private async bytesOfFiles(
		files: readonly string[]
	): Promise<Uint8Array[]> {
		const read = await Promise.all(
			files.map((file) => bytesOf(this.fileSystemService, toNative(file)))
		);
		return read.filter((bytes) => bytes !== undefined);
	}

	/**
	 * A feature moved to another route and renamed in one edit has no folder
	 * to follow, so the files of its old folder that make no instance, such
	 * as a README, go to its new folder. The old folder is the one whose
	 * every instance is gone and which held a file that came again.
	 */
	private async carriedFiles(
		instance: AddedInstance,
		home: NewHome,
		written: readonly Operation[]
	): Promise<Operation[]> {
		const { layout } = this.workspace;
		const texts = written.flatMap((operation) =>
			operation.kind === "write" && operation.bytes.length > 0
				? [operation]
				: []
		);
		if (!instance.folder || texts.length === 0) return [];
		const folders = new Set(
			layout.placed.flatMap((file) =>
				(file.folderNodes ?? []).map(({ folder }) => folder)
			)
		);
		const vanished = [...folders]
			.filter((folder) => {
				const held = layout.placed.filter((file) =>
					containsPosix(folder, file.source)
				);
				return (
					held.length > 0 &&
					held.every((file) =>
						this.removed.has(toNative(file.source))
					)
				);
			})
			.sort((a, b) => a.length - b.length);
		for (const folder of vanished) {
			const olds = await this.bytesOfFiles(
				layout.placed
					.filter((file) => containsPosix(folder, file.source))
					.map(({ source }) => source)
			);
			if (
				!texts.some(({ bytes }) =>
					olds.some((old) => sameBytes(old, bytes))
				)
			)
				continue;
			const [{ file, from }] = texts;
			const depth = from!
				.slice(instance.parentFolder.length + 1)
				.split("/").length;
			let into = toPosix(file);
			for (let up = depth - 1; up > 0; up--)
				into = path.posix.dirname(into);
			if (home.contents) into = path.posix.dirname(into);
			return into === folder
				? []
				: this.foreignOf(folder, into, instance);
		}
		return [];
	}

	private async foreignOf(
		folder: string,
		into: string,
		instance: AddedInstance
	): Promise<Operation[]> {
		const { layout } = this.workspace;
		const sources = new Set(layout.placed.map(({ source }) => source));
		const name = instanceKey([...instance.parent, instance.name]);
		const found: Operation[] = [];
		const walk = async (dir: string): Promise<void> => {
			const entries = await tryWithAsync(() =>
				this.fileSystemService.readDirectory(toNative(dir))
			);
			for (const [entry, type] of entries.unwrapOr([])) {
				const at = path.posix.join(dir, entry);
				if (isDirectoryType(type)) {
					await walk(at);
					continue;
				}
				const to = toNative(
					path.posix.join(into, path.posix.relative(folder, at))
				);
				if (
					sources.has(at) ||
					layout.isMounted(at) ||
					entry === GITKEEP ||
					entry.startsWith("@") ||
					RojoFile.metaStemOf(entry) !== undefined ||
					this.workspace.isIgnored(at) ||
					(!this.removed.has(to) &&
						(await this.fileSystemService.exists(to)))
				)
					continue;
				found.push({
					kind: "write",
					file: to,
					instance: name,
					bytes: await this.fileSystemService.readFileBytes(
						toNative(at)
					),
				});
				if (!this.removed.has(toNative(at)))
					found.push({
						kind: "remove",
						file: toNative(at),
						instance: name,
					});
			}
		};
		await walk(folder);
		return found;
	}

	private async forbidden(
		targets: readonly string[],
		removed: PathSet
	): Promise<string | undefined> {
		for (const to of targets) {
			if (!removed.has(to) && (await this.fileSystemService.exists(to)))
				return `${to} is already there`;
			if (this.workspace.isIgnored(toPosix(to))) return ignoredReason(to);
		}
		return undefined;
	}
}
