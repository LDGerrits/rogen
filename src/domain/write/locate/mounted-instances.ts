import path from "path";
import { toPosix } from "../../../base/path.js";
import {
	FileReader,
	FileType,
	isDirectoryType,
} from "../../../platform/file-system/file-system-service.js";
import { InstanceReference } from "../../roblox/roblox.js";
import { RojoFile } from "../../rojo/rojo.js";
import { SyncRules } from "../../rojo/sync-rules.js";
import { MountedLocation } from "../write-service.js";
import { TreeMount, TreeMounts } from "../write-tree.js";

export class MountedInstances {
	constructor(
		private readonly fileReader: FileReader,
		private readonly mounts: TreeMounts,
		private readonly rules: SyncRules
	) {}

	async instanceOf(source: string): Promise<readonly string[] | undefined> {
		const mount = this.mounts.covering(source);
		if (!mount) return undefined;
		const root = toPosix(mount.path);
		const relative = path.posix.relative(root, toPosix(source));
		if (relative === "") return mount.node;
		if (relative.startsWith("..")) return undefined;
		const names = relative.split("/");
		const leaf = names.pop()!;
		const folders = [...mount.node, ...names];
		const full = path.posix.join(root, relative);
		if (await this.fileReader.isDirectory(full)) return [...folders, leaf];
		return this.instanceOfFile(leaf, folders, full);
	}

	private instanceOfFile(
		name: string,
		folder: readonly string[],
		full: string
	): readonly string[] | undefined {
		if (RojoFile.isInitMeta(name)) return folder;
		const metaOf = RojoFile.metaStemOf(name);
		if (metaOf !== undefined) return [...folder, metaOf];
		const file = RojoFile.at(full, this.rules);
		if (file.isDefaultProject || file.isInit) return folder;
		if (file.kind === undefined || file.isProject) return undefined;
		return [...folder, file.instanceName];
	}

	async filesAt(reference: InstanceReference): Promise<MountedLocation[]> {
		const names = reference.text.split(reference.separator);
		const found: MountedLocation[] = [];
		for (const mount of this.mounts.all) {
			const rest = names.slice(mount.node.length);
			const within = mount.node.every(
				(name, at) => at >= names.length || name === names[at]
			);
			if (!within) continue;
			const source =
				rest.length > 0
					? await this.walk(mount, rest)
					: await this.rootOf(mount);
			if (source !== undefined)
				found.push({
					status: "mounted",
					source,
					exists: true,
					node: mount.node,
					instancePath:
						names.length >= mount.node.length ? names : mount.node,
				});
		}
		return found;
	}

	private async rootOf(mount: TreeMount): Promise<string> {
		const root = toPosix(mount.path);
		return (await this.fileReader.isDirectory(root))
			? ((await this.initFileIn(root)) ?? root)
			: root;
	}

	private async walk(
		mount: TreeMount,
		names: readonly string[]
	): Promise<string | undefined> {
		let directory = toPosix(mount.path);
		if (!(await this.fileReader.isDirectory(directory))) return undefined;
		for (const name of names.slice(0, -1)) {
			const entries = await this.fileReader.readDirectory(directory);
			if (
				!entries.some(
					([entry, type]) => entry === name && isDirectoryType(type)
				)
			)
				return undefined;
			directory = path.posix.join(directory, name);
		}
		const name = names[names.length - 1];
		const entries = await this.fileReader.readDirectory(directory);
		if (
			entries.some(
				([entry, type]) => entry === name && isDirectoryType(type)
			)
		) {
			const inside = path.posix.join(directory, name);
			return (await this.initFileIn(inside)) ?? inside;
		}
		const file = entries.find(
			([entry, type]: [string, FileType]) =>
				!isDirectoryType(type) &&
				this.instanceNameOf(directory, entry) === name
		);
		return file && path.posix.join(directory, file[0]);
	}

	private instanceNameOf(
		directory: string,
		entry: string
	): string | undefined {
		const file = RojoFile.at(path.posix.join(directory, entry), this.rules);
		return file.kind === undefined ||
			file.isInit ||
			file.isDefaultProject ||
			file.isProject
			? undefined
			: file.instanceName;
	}

	private async initFileIn(directory: string): Promise<string | undefined> {
		const entries = await this.fileReader.readDirectory(directory);
		const init = RojoFile.initReadFirst(entries.map(([entry]) => entry));
		return init && path.posix.join(directory, init);
	}
}
