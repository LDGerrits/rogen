import path from "path";
import {
	ancestors,
	contains,
	samePath,
	selfAndAncestors,
} from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	FileType,
} from "../../platform/file-system/file-system-service.js";
import { MirrorPlan, Operation } from "./mirror-plan.js";

const isLinkType = (type: FileType) => (type & FileType.SymbolicLink) !== 0;

const isRemoving = ({ kind }: Operation) =>
	kind === "remove" || kind === "prune";

/**
 * A folder that is a link holds files outside the project. When its instance
 * is gone, syncback removes the link and leaves what it points at, whatever
 * else the folder holds, as Rojo does; a renamed folder is written anew under
 * its new name, as Rojo writes it. A file deleted from a link whose instance
 * stays is still deleted through it.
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
			plan.leftBehind.filter(
				({ folder }) => !settled.some((link) => contains(link, folder))
			)
		);
	}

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
				if (!known.has(dir))
					known.set(
						dir,
						await LinkedFolders.isLink(this.fileSystemService, dir)
					);
				if (known.get(dir)) {
					links.add(dir);
					break;
				}
			}
		}
		return [...links];
	}

	private isRespelt(link: string, operations: readonly Operation[]): boolean {
		return operations.some(
			({ kind, file }) =>
				(kind === "write" || kind === "folder") &&
				[...ancestors(file)].some(
					(dir) => dir !== link && samePath(dir, link)
				)
		);
	}

	static async isLink(
		fileSystemService: FileSystemService,
		file: string
	): Promise<boolean> {
		const beside = await tryWithAsync(() =>
			fileSystemService.readDirectory(path.dirname(file))
		);
		const name = path.basename(file);
		const self = beside.isOk()
			? beside.value.find(([other]) => samePath(other, name))
			: undefined;
		return self !== undefined && isLinkType(self[1]);
	}
}
