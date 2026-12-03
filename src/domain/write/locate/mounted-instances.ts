import path from "path";
import { containsPath, containsPosix, toPosix } from "../../../base/path.js";
import {
	FileReader,
	FileType,
	isDirectoryType,
} from "../../../platform/file-system/file-system-service.js";
import { InstanceReference } from "../../roblox/roblox.js";
import { RojoFile } from "../../rojo/rojo.js";
import { SyncRules } from "../../rojo/sync-rules.js";
import { LandedFile, MountedLocation } from "../write-service.js";
import { TreeMount, TreeMounts } from "../write-tree.js";

export class MountedInstances {
	private readonly holding = new Map<string, Promise<boolean>>();
	private readonly projectFiles = new Map<string, boolean>();

	constructor(
		private readonly fileReader: FileReader,
		private readonly mounts: TreeMounts,
		private readonly rules: SyncRules
	) {}

	async instanceOf(source: string): Promise<readonly string[] | undefined> {
		const mount = this.mounts.covering(source);
		return mount && this.instanceIn(mount, source);
	}

	/**
	 * The instances the mounts put a file at. A project file in a folder below
	 * a mount decides what the folder holds, and names it, which this doesn't
	 * read, so such a file is unsure. A file inside a mount that `isIgnored`
	 * matches lands nowhere.
	 */
	async landingsOf(
		source: string,
		isIgnored: (file: string) => boolean = () => false
	): Promise<{
		readonly landed: LandedFile[];
		readonly unsure: boolean;
	}> {
		const landed: LandedFile[] = [];
		let unsure = false;
		const at = toPosix(source);
		for (const mount of this.mounts.all) {
			const target = toPosix(mount.path);
			const inside = containsPath(target, at);
			if (inside && isIgnored(at)) continue;
			if (
				at === target ||
				(inside && !(await this.holdsProject(target, at)))
			) {
				const instance = await this.instanceIn(mount, source);
				if (instance) landed.push(this.landed(at, instance));
			} else if (
				inside ||
				(this.isProjectFile(target) &&
					containsPosix(path.posix.dirname(target), at))
			) {
				unsure = true;
			}
		}
		return { landed, unsure };
	}

	/**
	 * Every file a mount below `within` puts in the game. A folder that holds a
	 * project file is left out, but for the project file of a mounted folder.
	 */
	async placed(
		within: (target: string) => boolean,
		isIgnored: (file: string) => boolean
	): Promise<LandedFile[]> {
		const found: LandedFile[] = [];
		for (const mount of this.mounts.all) {
			const target = toPosix(mount.path);
			if (!within(target)) continue;
			if (await this.fileReader.isDirectory(target))
				await this.collect(target, mount.node, isIgnored, found);
			else if (await this.fileReader.exists(target))
				found.push(this.landed(target, mount.node));
		}
		return found;
	}

	private async collect(
		directory: string,
		node: readonly string[],
		isIgnored: (file: string) => boolean,
		found: LandedFile[],
		isRoot = true
	): Promise<void> {
		const entries = await this.fileReader.readDirectory(directory);
		const projects = entries.filter(
			([name, type]) =>
				!isDirectoryType(type) &&
				RojoFile.at(path.posix.join(directory, name), this.rules)
					.isProject
		);
		if (projects.length > 0) {
			const root = projects.find(
				([name]) =>
					RojoFile.at(path.posix.join(directory, name), this.rules)
						.isDefaultProject
			);
			if (isRoot && root)
				found.push(
					this.landed(path.posix.join(directory, root[0]), node)
				);
			return;
		}
		for (const [name, type] of entries) {
			const full = path.posix.join(directory, name);
			if (isDirectoryType(type))
				await this.collect(
					full,
					[...node, name],
					isIgnored,
					found,
					false
				);
			else if (
				RojoFile.metaStemOf(name) === undefined &&
				!RojoFile.isInitMeta(name) &&
				!isIgnored(full)
			) {
				const instance = this.instanceOfFile(name, node, full);
				if (instance) found.push(this.landed(full, instance));
			}
		}
	}

	private landed(
		source: string,
		instancePath: readonly string[]
	): LandedFile {
		const { codeKind: code } = RojoFile.at(source, this.rules);
		return { source, instancePath, ...(code && { code }) };
	}

	private async holdsProject(root: string, source: string): Promise<boolean> {
		if (
			path.posix.dirname(source) === root &&
			RojoFile.at(source, this.rules).isDefaultProject
		)
			return false;
		let directory = root;
		const names = path.posix
			.relative(root, path.posix.dirname(source))
			.split("/")
			.filter((name) => name !== "");
		for (const name of ["", ...names]) {
			directory = path.posix.join(directory, name);
			if (await this.holdsProjectFile(directory)) return true;
		}
		return false;
	}

	private isProjectFile(file: string): boolean {
		let is = this.projectFiles.get(file);
		if (is === undefined) {
			is = RojoFile.at(file, this.rules).isProject;
			this.projectFiles.set(file, is);
		}
		return is;
	}

	private holdsProjectFile(directory: string): Promise<boolean> {
		let holds = this.holding.get(directory);
		if (!holds) {
			holds = this.fileReader
				.readDirectory(directory)
				.then((entries) =>
					entries.some(
						([entry, type]) =>
							!isDirectoryType(type) &&
							RojoFile.at(
								path.posix.join(directory, entry),
								this.rules
							).isProject
					)
				);
			this.holding.set(directory, holds);
		}
		return holds;
	}

	private async instanceIn(
		mount: TreeMount,
		source: string
	): Promise<readonly string[] | undefined> {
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
