import path from "path";
import { ErrorUtils } from "../../base/errors.js";
import { selfAndAncestors, toNative } from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	isDirectoryType,
} from "../../platform/file-system/file-system-service.js";

type Change =
	| { readonly kind: "rename"; readonly from: string; readonly to: string }
	| { readonly kind: "created"; readonly path: string }
	| { readonly kind: "createdFolder"; readonly path: string }
	| {
			readonly kind: "changed";
			readonly path: string;
			readonly earlier: Uint8Array;
	  }
	| {
			readonly kind: "removed";
			readonly path: string;
			readonly kept: string;
	  }
	| { readonly kind: "pruned"; readonly folders: readonly string[] };

/**
 * What a plan's operations did, so a failed run can put the tree back. A
 * removed file is moved into `trash` and only deleted by `discard`, once every
 * operation has worked.
 */
export class PlanUndoLog {
	private readonly changes: Change[] = [];

	constructor(
		private readonly fileSystemService: FileSystemService,
		readonly trash: string
	) {}

	async rename(from: string, to: string): Promise<void> {
		await this.fileSystemService.rename(from, to, true);
		this.changes.push({ kind: "rename", from, to });
	}

	async write(file: string, bytes: Uint8Array): Promise<void> {
		const earlier = (await this.fileSystemService.isFile(file))
			? await this.fileSystemService.readFileBytes(file)
			: undefined;
		await this.recordMissing(path.dirname(file));
		const change: Change =
			earlier === undefined
				? { kind: "created", path: file }
				: { kind: "changed", path: file, earlier };
		try {
			await this.fileSystemService.writeFileBytes(file, bytes);
		} catch (error) {
			// A write that stops partway leaves a file to put back; one that
			// never starts, because a file is where a folder goes, leaves none.
			if (await this.fileSystemService.isFile(file))
				this.changes.push(change);
			throw error;
		}
		this.changes.push(change);
	}

	async createFolder(folder: string): Promise<void> {
		await this.recordMissing(folder);
		await this.fileSystemService.createDirectory(folder);
	}

	async remove(file: string): Promise<void> {
		if (!(await this.fileSystemService.exists(file))) return;
		const kept = await this.placeInTrash(file);
		await this.move(file, kept);
		this.changes.push({ kind: "removed", path: file, kept });
	}

	async prune(folder: string): Promise<void> {
		this.changes.push({
			kind: "pruned",
			folders: await this.foldersOf(folder),
		});
		await this.fileSystemService.delete(folder, true);
	}

	/** Puts back what was done, newest first, and says what it could not. */
	async undo(): Promise<string[]> {
		const left: string[] = [];
		for (const change of this.changes.reverse()) {
			const undone = await tryWithAsync(() => this.reverse(change));
			if (undone.isErr()) left.push(this.stateOf(change));
		}
		return left;
	}

	async discard(): Promise<void> {
		await this.fileSystemService
			.delete(this.trash, true)
			.catch(() => undefined);
	}

	private async reverse(change: Change): Promise<void> {
		if (change.kind === "rename")
			return this.fileSystemService.rename(change.to, change.from, true);
		if (change.kind === "created")
			return this.fileSystemService.delete(change.path);
		if (change.kind === "changed") {
			const now = await this.fileSystemService.readFileBytes(change.path);
			if (Buffer.from(now).equals(change.earlier)) return;
			return this.fileSystemService.writeFileBytes(
				change.path,
				change.earlier
			);
		}
		if (change.kind === "removed")
			return this.move(change.kept, change.path);
		if (change.kind === "pruned") return this.remake(change.folders);
		if (!(await this.fileSystemService.exists(change.path))) return;
		if (!(await this.isEmptyTree(change.path)))
			throw new Error("it holds files");
		return this.fileSystemService.delete(change.path, true);
	}

	/** Where a removed file waits, under the name of its place in the tree. */
	private async placeInTrash(file: string): Promise<string> {
		const root = path.dirname(path.dirname(this.trash));
		const inside = path.relative(root, file);
		const named =
			inside !== "" &&
			inside !== ".." &&
			!inside.startsWith(`..${path.sep}`) &&
			!path.isAbsolute(inside)
				? inside
				: path.join(
						"outside",
						file
							.replace(/^([A-Za-z]):/, "$1")
							.replace(/^[\\/]+/, "")
					);
		let kept = path.join(this.trash, named);
		for (let copy = 1; await this.fileSystemService.exists(kept); copy++)
			kept = path.join(this.trash, `${named}~${copy}`);
		await this.fileSystemService.createDirectory(path.dirname(kept));
		return kept;
	}

	/** Renames, or copies and deletes where the two places are on different file systems. */
	private async move(from: string, to: string): Promise<void> {
		try {
			await this.fileSystemService.rename(from, to);
		} catch (error) {
			if (!ErrorUtils.hasCode(error, "EXDEV")) throw error;
			await this.copyTree(from, to);
			await this.fileSystemService.delete(from, true);
		}
	}

	private async copyTree(from: string, to: string): Promise<void> {
		if (!(await this.fileSystemService.isDirectory(from)))
			return this.fileSystemService.copyFile(from, to);
		await this.fileSystemService.createDirectory(to);
		for (const [name] of await this.fileSystemService.readDirectory(from))
			await this.copyTree(path.join(from, name), path.join(to, name));
	}

	private async remake(folders: readonly string[]): Promise<void> {
		for (const folder of folders)
			await this.fileSystemService.createDirectory(folder);
	}

	private stateOf(change: Change): string {
		if (change.kind === "rename")
			return `${toNative(change.to)} could not be renamed back to ${toNative(change.from)}`;
		if (change.kind === "created")
			return `${toNative(change.path)} was made by this run and could not be removed`;
		if (change.kind === "changed")
			return `${toNative(change.path)} could not be set back to its earlier content`;
		if (change.kind === "removed")
			return `${toNative(change.path)} was removed by this run and could not be put back; its content is kept at ${toNative(change.kept)}`;
		if (change.kind === "pruned")
			return `${toNative(change.folders[0])} was removed by this run and could not be made again`;
		return `${toNative(change.path)} was a folder made by this run and could not be removed`;
	}

	/** The folder and the folders below it, which are all empty. */
	private async foldersOf(folder: string): Promise<string[]> {
		const found = [folder];
		for (const [name] of await this.fileSystemService.readDirectory(folder))
			found.push(...(await this.foldersOf(path.join(folder, name))));
		return found;
	}

	private async isEmptyTree(folder: string): Promise<boolean> {
		for (const [name, type] of await this.fileSystemService.readDirectory(
			folder
		))
			if (
				!isDirectoryType(type) ||
				!(await this.isEmptyTree(path.join(folder, name)))
			)
				return false;
		return true;
	}

	private async recordMissing(folder: string): Promise<void> {
		let missing: string | undefined;
		for (const at of selfAndAncestors(folder)) {
			if (await this.fileSystemService.exists(at)) break;
			missing = at;
		}
		if (missing !== undefined)
			this.changes.push({ kind: "createdFolder", path: missing });
	}
}
