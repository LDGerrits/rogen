import path from "path";
import {
	CancelledError,
	ErrorUtils,
	IoError,
	failureReason,
} from "../../base/errors.js";
import {
	PathSet,
	ancestors,
	isInside,
	samePath,
	toNative,
} from "../../base/path.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";
import { ConfigLocations, WriteService } from "../write/write-service.js";
import { instanceKey } from "../roblox/roblox.js";
import { Expected, MirrorPlan, Operation } from "./mirror-plan.js";
import { landingMiss } from "./draft-routing.js";
import { PlanUndoLog } from "./plan-undo-log.js";
import { SyncbackRequest, SyncbackResult } from "./syncback.js";

interface Failure {
	readonly cancelled: boolean;
	readonly reason: string;
	readonly full?: boolean;
}

const failureOf = (file: string, error: unknown): Failure => ({
	cancelled: false,
	reason: `${toNative(file)}: ${failureReason(error as Error)}`,
	full: ErrorUtils.hasCode(error, "ENOSPC", "EDQUOT"),
});

const relativeFirst = (parent: string, file: string) =>
	path.relative(parent, file).split(path.sep)[0];

const isLinkType = (type: FileType) => (type & FileType.SymbolicLink) !== 0;

export const FULL_DISK_HINT =
	"Free some space on the disk, then run syncback again.";

export const BUSY_FILE_HINT =
	"Close whatever holds it, or fix its permissions, then run syncback again.";

export interface ApplyHold {
	readonly trash: string;
	readonly signal: AbortSignal;
	keepTrash(): void;
}

export class PlanWriter {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@WriteService private readonly writeService: WriteService
	) {}

	async write(
		request: SyncbackRequest,
		plan: MirrorPlan,
		hold: ApplyHold
	): Promise<Result<SyncbackResult, Error>> {
		const failure = await this.apply(plan, hold);
		if (failure) return err(failure);
		const warnings = await this.verify(request, plan.expected);
		return ok({
			project: request.project,
			changes: plan.changes,
			listed: plan.listed,
			unplaced: plan.unplaced,
			compiled: plan.compiled,
			leftBehind: plan.leftBehind,
			warnings,
		});
	}

	private async apply(
		plan: MirrorPlan,
		hold: ApplyHold
	): Promise<Error | undefined> {
		const log = new PlanUndoLog(this.fileSystemService, hold.trash);
		const failure = await this.applyAll(plan, hold.signal, log);
		if (failure === undefined) {
			await log.discard();
			return undefined;
		}
		const left = await log.undo();
		if (left.length === 0) {
			await log.discard();
			return failure.cancelled
				? new CancelledError(
						"Syncback stopped before it finished, so nothing was changed."
					)
				: new IoError(
						`Syncback could not change ${failure.reason}. Nothing was changed.`,
						failure.full ? FULL_DISK_HINT : BUSY_FILE_HINT
					);
		}
		hold.keepTrash();
		return new IoError(
			`Syncback stopped (${failure.cancelled ? "it was interrupted" : failure.reason}) and could not undo all of it, so the source tree is not as it was: ${left.join("; ")}.`,
			`Put these right by hand${left.some((state) => state.includes(hold.trash)) ? `: the removed files are in ${toNative(hold.trash)}` : ""}, then run syncback again.`
		);
	}

	private async applyAll(
		plan: MirrorPlan,
		signal: AbortSignal,
		log: PlanUndoLog
	): Promise<Failure | undefined> {
		const order = { write: 0, folder: 0, remove: 1, prune: 2 } as const;
		const linked = await this.throughLinks(plan.operations);
		const kept = linked.operations;
		const writes = kept.filter(({ kind }) => kind === "write");
		const created = new PathSet(
			kept
				.filter(({ kind }) => kind === "write" || kind === "folder")
				.map(({ file }) => file)
		);
		// A rename that only changes case writes the old file where the file
		// system folds case, so the old file takes the new name first.
		const rank = (operation: Operation) =>
			operation.kind === "remove" && created.has(operation.file)
				? -1
				: order[operation.kind];
		const operations = [...kept].sort((a, b) => rank(a) - rank(b));
		try {
			for (const { from, to } of linked.renames)
				await log.rename(from, to);
		} catch (error) {
			return failureOf(linked.renames[0].from, error);
		}
		const respelling = await this.respellFolders(operations, log);
		if (respelling) return respelling;
		for (const operation of operations) {
			if (signal.aborted) return { cancelled: true, reason: "" };
			try {
				if (operation.kind === "write")
					await log.write(operation.file, operation.bytes);
				else if (operation.kind === "folder")
					await log.createFolder(operation.file);
				else if (operation.kind === "remove") {
					const renamed = writes.find(({ file }) =>
						samePath(file, operation.file)
					);
					if (renamed) await log.rename(operation.file, renamed.file);
					else await log.remove(operation.file);
				} else if (await this.isEmptyFolder(operation.file))
					await log.prune(operation.file);
			} catch (error) {
				return failureOf(operation.file, error);
			}
		}
		return undefined;
	}

	/**
	 * A folder that is a link holds files outside the project, so deleting its
	 * instance removes the link and leaves what it points at. When the same
	 * files come back unchanged beside it under a new name, the link takes
	 * that name instead.
	 */
	private async throughLinks(operations: readonly Operation[]): Promise<{
		readonly operations: readonly Operation[];
		readonly renames: readonly { from: string; to: string }[];
	}> {
		const dropped = new Set<Operation>();
		const added: Operation[] = [];
		const renames: { from: string; to: string }[] = [];
		for (const prune of operations.filter(({ kind }) => kind === "prune")) {
			if (!(await this.isLink(prune.file))) continue;
			const removed = operations.filter(
				({ kind, file }) =>
					kind === "remove" && isInside(file, prune.file)
			);
			const left = await this.filesUnder(prune.file);
			if (
				removed.length === 0 ||
				left.some(
					(file) =>
						!removed.some((operation) =>
							samePath(operation.file, file)
						)
				)
			)
				continue;
			dropped.add(prune);
			for (const operation of removed) dropped.add(operation);
			const moved = await this.movedTo(prune.file, removed, operations);
			if (moved) {
				renames.push({ from: prune.file, to: moved.root });
				for (const operation of moved.operations)
					dropped.add(operation);
			} else added.push({ ...prune, kind: "remove" });
		}
		return {
			operations: [
				...operations.filter((operation) => !dropped.has(operation)),
				...added,
			],
			renames,
		};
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

	private async isLink(file: string): Promise<boolean> {
		const beside = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(path.dirname(file))
		);
		const name = path.basename(file);
		const self = beside.isOk()
			? beside.value.find(([other]) => samePath(other, name))
			: undefined;
		return self !== undefined && isLinkType(self[1]);
	}

	/**
	 * Where the file system ignores case, a folder renamed by letter case alone
	 * is the folder to remove and the folder to write into at once, so it gets
	 * its new spelling before anything is written.
	 */
	private async respellFolders(
		operations: readonly Operation[],
		log: PlanUndoLog
	): Promise<Failure | undefined> {
		const pruned = operations.filter(({ kind }) => kind === "prune");
		const respelt = new Set<string>();
		for (const { file } of operations.filter(
			({ kind }) => kind === "write" || kind === "folder"
		))
			for (const dir of [...ancestors(file)].reverse())
				for (const old of pruned)
					if (
						path.basename(old.file) !== path.basename(dir) &&
						samePath(old.file, dir) &&
						!respelt.has(dir)
					) {
						respelt.add(dir);
						try {
							await log.rename(old.file, dir);
						} catch (error) {
							if (!isMissingPath(error as Error))
								return failureOf(old.file, error);
						}
					}
		return undefined;
	}

	private async isEmptyFolder(dir: string): Promise<boolean> {
		if (await this.isLink(dir)) return false;
		return this.isEmptyTree(dir);
	}

	private async isEmptyTree(dir: string): Promise<boolean> {
		const entries = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(dir)
		);
		if (entries.isErr()) return false;
		for (const [name, type] of entries.value)
			if (
				isLinkType(type) ||
				!isDirectoryType(type) ||
				!(await this.isEmptyTree(path.join(dir, name)))
			)
				return false;
		return true;
	}

	private async verify(
		request: SyncbackRequest,
		expected: readonly Expected[]
	): Promise<Diagnostic[]> {
		if (expected.length === 0 || request.project.compiledPath !== undefined)
			return [];
		const located = await this.writeService.locate(request.selection, {
			args: expected.map(({ file }) => file),
			cwd: request.cwd,
		});
		if (located.isErr()) return [];
		const warnings: Diagnostic[] = [];
		const here: ConfigLocations | undefined = located.value.configs.find(
			({ config }) => config.id === request.project.id
		);
		for (const landing of expected) {
			const { file, instance } = landing;
			if (
				landingMiss(
					landing,
					here?.files ?? [],
					request.project.syncRules
				) === undefined
			)
				continue;
			const location = here?.files.find(
				({ source }) => toNative(source) === file
			);
			const found = location?.status === "placed" ? location : undefined;
			warnings.push(
				warningDiagnostic(
					"syncback.misplaced",
					{ resource: file },
					found
						? `this file was written for ${instanceKey(instance)}, and lands at ${instanceKey(found.instancePath)}. Move it to where routing puts it at ${instanceKey(instance)}.`
						: `this file was written for ${instanceKey(instance)}, and no instance comes from it. Check the routes of ${request.project.label}.`
				)
			);
		}
		return warnings;
	}
}
