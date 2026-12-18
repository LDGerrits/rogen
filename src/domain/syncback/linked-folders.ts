import path from "path";
import {
	ancestors,
	contains,
	isInside,
	samePath,
	selfAndAncestors,
} from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";
import { MirrorPlan, Operation, Rename } from "./mirror-plan.js";

const relativeFirst = (parent: string, file: string) =>
	path.relative(parent, file).split(path.sep)[0];

const isLinkType = (type: FileType) => (type & FileType.SymbolicLink) !== 0;

const isRemoving = ({ kind }: Operation) =>
	kind === "remove" || kind === "prune";

/**
 * A folder that is a link holds files outside the project. When its instance
 * is gone, syncback removes the link and leaves what it points at, whatever
 * else the folder holds; when the same files come back unchanged beside it
 * under a new name, the link takes that name. A file deleted from a link
 * whose instance stays is still deleted through it.
 */
export class LinkedFolders {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async through(plan: MirrorPlan): Promise<MirrorPlan> {
		const { operations } = plan;
		const dropped = new Set<Operation>();
		const added: Operation[] = [];
		const renames: Rename[] = [];
		const settled: string[] = [];
		for (const link of await this.goneLinks(plan)) {
			if (this.isRespelt(link, operations)) continue;
			const inside = operations.filter(
				(operation) =>
					isRemoving(operation) && contains(link, operation.file)
			);
			const removed = inside.filter(({ kind }) => kind === "remove");
			if (removed.length === 0) continue;
			const self = inside.find(({ file }) => samePath(file, link));
			settled.push(link);
			for (const operation of inside) dropped.add(operation);
			const left = await this.filesUnder(link);
			const moved =
				self &&
				left.every((file) =>
					removed.some((operation) => samePath(operation.file, file))
				)
					? await this.movedTo(link, removed, operations)
					: undefined;
			if (moved) {
				renames.push({ from: link, to: moved.root });
				for (const operation of moved.operations)
					dropped.add(operation);
			} else
				added.push({
					kind: "remove",
					file: link,
					instance: (self ?? removed[0]).instance,
				});
		}
		if (settled.length === 0) return plan;
		return plan.withLinks(
			[
				...operations.filter((operation) => !dropped.has(operation)),
				...added,
			],
			[...dropped],
			[...plan.renames, ...renames],
			plan.leftBehind.filter(
				({ folder }) => !settled.some((link) => contains(link, folder))
			)
		);
	}

	/**
	 * The outermost link of each removal that lies in a folder whose instance
	 * is gone.
	 */
	private async goneLinks(plan: MirrorPlan): Promise<string[]> {
		const gone = [
			...plan.goneFolders,
			...plan.operations
				.filter(({ kind }) => kind === "prune")
				.map(({ file }) => file),
		];
		const links = new Set<string>();
		const known = new Map<string, boolean>();
		for (const { kind, file } of plan.operations.filter(isRemoving)) {
			const chain = [
				...(kind === "prune"
					? selfAndAncestors(file)
					: ancestors(file)),
			]
				.filter((dir) => gone.some((folder) => contains(folder, dir)))
				.reverse();
			for (const dir of chain) {
				if (!known.has(dir)) known.set(dir, await this.isLink(dir));
				if (known.get(dir)) {
					links.add(dir);
					break;
				}
			}
		}
		return [...links];
	}

	/** Where the file system folds case, the link only takes a new spelling. */
	private isRespelt(link: string, operations: readonly Operation[]): boolean {
		return operations.some(
			({ kind, file }) =>
				(kind === "write" || kind === "folder") &&
				[...ancestors(file)].some(
					(dir) => dir !== link && samePath(dir, link)
				)
		);
	}

	private async filesUnder(dir: string): Promise<string[]> {
		const entries = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(dir)
		);
		const files: string[] = [];
		for (const [name, type] of entries.unwrapOr([])) {
			const at = path.join(dir, name);
			if (!isDirectoryType(type)) files.push(at);
			else files.push(...(await this.filesUnder(at)));
		}
		return files;
	}

	private async movedTo(
		link: string,
		removed: readonly Operation[],
		operations: readonly Operation[]
	): Promise<{ root: string; operations: Operation[] } | undefined> {
		const parent = path.dirname(link);
		const roots = new Set(
			operations
				.filter(({ file }) => isInside(file, parent))
				.map(({ file }) =>
					path.join(parent, relativeFirst(parent, file))
				)
		);
		for (const root of roots) {
			if (samePath(root, link)) continue;
			const there = operations.filter(({ file }) => isInside(file, root));
			const writes = there.filter(({ kind }) => kind === "write");
			const same =
				writes.length === removed.length &&
				there.every(
					({ kind }) => kind === "write" || kind === "folder"
				);
			if (!same || (await this.fileSystemService.exists(root))) continue;
			let identical = true;
			for (const write of writes as (Operation & { kind: "write" })[]) {
				const old = path.join(link, path.relative(root, write.file));
				identical &&=
					removed.some(({ file }) => file === old) &&
					(await this.sameBytes(old, write.bytes));
			}
			if (identical) return { root, operations: there };
		}
		return undefined;
	}

	private async sameBytes(file: string, bytes: Uint8Array): Promise<boolean> {
		const read = await tryWithAsync(() =>
			this.fileSystemService.readFileBytes(file)
		);
		return read.isOk() && Buffer.from(read.value).equals(bytes);
	}

	async isLink(file: string): Promise<boolean> {
		const beside = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(path.dirname(file))
		);
		const name = path.basename(file);
		const self = beside.isOk()
			? beside.value.find(([other]) => samePath(other, name))
			: undefined;
		return self !== undefined && isLinkType(self[1]);
	}
}
