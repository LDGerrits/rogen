import chokidar from "chokidar";
import * as fs from "fs";
import path from "path";
import { isUnfollowableLink } from "../file-system/disk-file-system-service.js";
import { FileType } from "../file-system/file-system-service.js";
import { ErrorUtils } from "../../base/errors.js";
import { containsPath, toPosix } from "../../base/path.js";
import { isLinux } from "../../base/platform.js";
import { FileChange, FileChangeType } from "../file-system/file-changes.js";
import { LogService } from "../log/log-service.js";
import { AbstractWatcher } from "./abstract-watcher.js";
import { WatchFilter, WatchOptions } from "./watcher.js";
import { InstantiationService } from "../instantiation/instantiation-service.js";

const REVIVAL_INTERVAL_MS = 500;

interface RawDetails {
	readonly watchedPath?: string;
}

const CHOKIDAR_EVENTS = [
	["add", FileChangeType.ADDED, FileType.File],
	["addDir", FileChangeType.ADDED, FileType.Directory],
	["change", FileChangeType.UPDATED, FileType.File],
	["unlink", FileChangeType.DELETED, FileType.File],
	["unlinkDir", FileChangeType.DELETED, FileType.Directory],
] as const;

export class DiskWatcher extends AbstractWatcher {
	private session: WatchSession | undefined;

	constructor(
		@LogService logService: LogService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		super(logService);
	}

	protected async startWatching(
		paths: readonly string[],
		options: WatchOptions
	): Promise<void> {
		this.session = this.instantiationService.createInstance(
			WatchSession,
			[...paths, ...(options.shallow ?? [])],
			new WatchFilter(paths, options),
			options.reportsUnreadable ?? [],
			(change) => this.fireChange(change)
		);
		await this.session.start();
	}

	override stop(): Promise<void> {
		this.session?.cancelStart();
		return super.stop();
	}

	protected async stopWatching(): Promise<void> {
		const { session } = this;
		this.session = undefined;
		await session?.close();
	}
}

class WatchSession {
	private readonly watcher: chokidar.FSWatcher;
	/**
	 * Links seen that aren't followed; chokidar reports nothing about them, so
	 * their coming and going is reported here.
	 */
	private readonly unfollowed = new Set<string>();
	private ready = false;
	private closed = false;
	/**
	 * What the filter answered while chokidar scanned, which asks about each
	 * path three times: a folder of 15,000 files took seconds to look at.
	 */
	private readonly answers = new Map<string, boolean>();
	private readonly seen = new Map<string, string | undefined>();
	/**
	 * Folders chokidar could not read; chokidar reports nothing when one
	 * becomes readable, so that is reported here.
	 */
	private readonly refused = new Set<string>();
	/**
	 * The folder chokidar found at each path, to tell when another replaced it.
	 * Kept on Linux only.
	 */
	private readonly folders = new Map<string, string>();
	/**
	 * Folders deleted since the last look. On Linux a watch follows the folder,
	 * not its path, and chokidar keeps the old one when the path is there again
	 * before it looks.
	 */
	private readonly deleted = new Set<string>();
	private readonly revived = new Set<string>();
	/** Roots whose watch was closed here, and whether each is known to be gone. */
	private readonly deadRoots = new Map<string, boolean>();
	private readonly renamed = new Map<string, number>();
	private readonly unreportedUntilWatched = new Map<
		string,
		{ fileType: FileType; handedBackAt: number; replaced: boolean }
	>();
	private tick = 0;
	private revival: NodeJS.Timeout | undefined;
	/**
	 * Ends a start still waiting for chokidar, which never reports ready once
	 * closed.
	 */
	private cancel: (() => void) | undefined;

	constructor(
		private readonly roots: readonly string[],
		private readonly filter: WatchFilter,
		reportsUnreadable: readonly string[],
		private readonly fire: (change: FileChange) => void,
		@LogService private readonly logService: LogService
	) {
		this.watcher = chokidar.watch([...roots], {
			ignoreInitial: true,
			persistent: true,
			followSymlinks: true,
			disableGlobbing: true,
			ignored: (target: string, stats?: fs.Stats) => {
				if (
					isLinux &&
					stats?.isDirectory() &&
					!this.folders.has(target)
				)
					this.folders.set(target, identityIn(stats));
				return this.skips(target, () => filter.skips(target));
			},
		});

		for (const [event, type, fileType] of CHOKIDAR_EVENTS)
			this.watcher.on(event, (p) => this.fireEvent(type, p, fileType));
		this.watcher.on("unlinkDir", (p) => {
			this.folders.delete(toPosix(p));
			if (this.revived.delete(toPosix(p))) closeWatches(this.watcher, p);
		});

		this.watcher.on(
			"raw",
			(event: string, name: string | null, details?: RawDetails) => {
				this.dropRemovedLinks();
				if (
					event !== "rename" ||
					name === null ||
					details?.watchedPath === undefined
				)
					return;
				if (path.isAbsolute(name)) {
					this.dropDead(details.watchedPath);
					return;
				}
				this.recordDeleted(name, details.watchedPath);
				this.reportReplaced(name, details.watchedPath);
			}
		);

		this.watcher.on("error", (error) => {
			this.recordRefused(error);
			this.reportError(error, reportsUnreadable);
		});
	}

	async start(): Promise<void> {
		// Until chokidar is ready, new files count as initial and are ignored.
		const cancelled = await new Promise<boolean>((resolve) => {
			this.cancel = () => resolve(true);
			this.watcher.once("ready", () => resolve(false));
		});
		this.cancel = undefined;
		if (cancelled || this.closed) return;
		this.ready = true;
		this.answers.clear();
		this.watchForReturns();
	}

	cancelStart(): void {
		this.cancel?.();
	}

	async close(): Promise<void> {
		this.closed = true;
		clearInterval(this.revival);
		clearThrottles(this.watcher);
		await this.watcher.close();
	}

	private reportError(error: Error, reported: readonly string[]): void {
		const message = `Can't watch part of the project: ${error.message}`;
		if (!ErrorUtils.hasCode(error, "EACCES", "EPERM"))
			this.logService.error(message);
		else if (isUnder(error, reported)) this.logService.debug(message);
		else this.logService.warn(message);
	}

	private recordRefused(error: Error): void {
		const { path: failed } = error as NodeJS.ErrnoException;
		if (
			failed !== undefined &&
			ErrorUtils.hasCode(error, "EACCES", "EPERM")
		)
			this.refused.add(failed);
	}

	/**
	 * Rewatches roots that came back or began as a new place, folders that
	 * became readable, and folders replaced at once: chokidar sees none of
	 * them.
	 */
	private watchForReturns(): void {
		for (const root of this.roots)
			if (!this.seen.has(root)) this.seen.set(root, identityOf(root));
		this.revival = setInterval(() => {
			this.tick++;
			this.reportDeadRoots();
			this.reviveRoots();
			this.reviveRefused();
			this.reviveDeleted();
			this.forgetRenamed();
			this.reportNowWatched();
		}, REVIVAL_INTERVAL_MS);
		this.revival.unref();
	}

	private reviveRoots(): void {
		for (const root of this.roots) {
			const now = identityOf(root);
			if (now === this.seen.get(root)) continue;
			this.seen.set(root, now);
			if (now === undefined) continue;
			if (statOf(root)?.isDirectory())
				this.rewatch(
					root,
					FileType.Directory,
					this.folders.has(toPosix(root))
				);
			else this.rewatch(root, FileType.File);
		}
	}

	private reviveRefused(): void {
		for (const dir of this.refused) {
			try {
				fs.readdirSync(dir);
			} catch (error) {
				if (!ErrorUtils.hasCode(error, "EACCES", "EPERM"))
					this.refused.delete(dir);
				continue;
			}
			this.refused.delete(dir);
			this.rewatch(dir, FileType.Directory);
		}
	}

	/**
	 * On Windows a deleted folder is named by its full path, and Node 22.12 and
	 * later say so without end until its watch is closed. chokidar leaves that
	 * watch open for a root, and for a folder that is there again before it
	 * looks.
	 */
	private dropDead(watchedPath: string): void {
		closeWatches(this.watcher, watchedPath);
		const root = this.roots.find(
			(each) => toPosix(each) === toPosix(watchedPath)
		);
		if (root === undefined) this.deleted.add(path.normalize(watchedPath));
		else {
			this.seen.set(root, undefined);
			this.deadRoots.set(root, false);
		}
	}

	/**
	 * A root can go before chokidar looked again, or while it opens a new watch,
	 * and then nothing tells chokidar that what was in it is gone.
	 */
	private reportDeadRoots(): void {
		for (const [root, wasGone] of this.deadRoots) {
			const isGone = statOf(root) === undefined;
			this.deadRoots.set(root, isGone);
			if (isGone && !wasGone)
				this.fireEvent(
					FileChangeType.DELETED,
					root,
					FileType.Directory
				);
		}
	}

	private recordDeleted(name: string, watchedPath: string): void {
		if (
			name === path.basename(watchedPath) &&
			this.folders.has(toPosix(watchedPath)) &&
			!this.roots.includes(watchedPath)
		)
			this.deleted.add(watchedPath);
	}

	/**
	 * inotify names a file twice in its folder when it is moved away or deleted
	 * and then made anew, and once when another file is renamed over it.
	 */
	private reportReplaced(name: string, watchedPath: string): void {
		if (!this.folders.has(toPosix(watchedPath))) return;
		const target = path.join(watchedPath, name);
		const now = Date.now();
		if (!this.renamed.has(target)) {
			this.renamed.set(target, now);
			return;
		}
		this.renamed.delete(target);
		if (this.filter.skips(target) || !statOf(target)?.isFile()) return;
		this.fireEvent(FileChangeType.UPDATED, target, FileType.File, true);
	}

	private forgetRenamed(): void {
		const oldest = Date.now() - REVIVAL_INTERVAL_MS;
		for (const [target, at] of this.renamed)
			if (at < oldest) this.renamed.delete(target);
	}

	private reviveDeleted(): void {
		if (this.deleted.size === 0) return;
		const watched = this.watcher.getWatched();
		for (const dir of this.deleted) {
			const now = identityOf(dir);
			if (watched[dir] && now === undefined) continue;
			this.deleted.delete(dir);
			const known = this.folders.get(toPosix(dir));
			const isWatchedAnew =
				known === undefined ? isOpen(this.watcher, dir) : known === now;
			if (watched[dir] && !isWatchedAnew)
				this.rewatch(dir, FileType.Directory, true);
		}
	}

	private rewatch(
		target: string,
		fileType: FileType,
		replaced = false
	): void {
		if (replaced) {
			this.folders.delete(toPosix(target));
			this.revived.add(toPosix(target));
			this.watcher.unwatch(target);
		}
		this.watcher.add(target);
		this.unreportedUntilWatched.set(target, {
			fileType,
			handedBackAt: this.tick,
			replaced,
		});
	}

	private reportNowWatched(): void {
		if (this.unreportedUntilWatched.size === 0) return;
		const watched = this.watcher.getWatched();
		for (const [target, { fileType, handedBackAt, replaced }] of this
			.unreportedUntilWatched) {
			const handedBackThisTick = handedBackAt === this.tick;
			if (
				handedBackThisTick ||
				!isWatched(watched, target, fileType) ||
				(replaced && !isOpen(this.watcher, toPosix(target)))
			)
				continue;
			this.unreportedUntilWatched.delete(target);
			if (replaced)
				this.fireEvent(FileChangeType.DELETED, target, fileType);
			this.fireEvent(FileChangeType.ADDED, target, fileType);
		}
	}

	private skips(target: string, filtered: () => boolean): boolean {
		const known = this.answers.get(target);
		if (known !== undefined) return known;
		const skipped = filtered() || this.skipUnfollowable(target);
		if (!this.ready) this.answers.set(target, skipped);
		return skipped;
	}

	private skipUnfollowable(target: string): boolean {
		if (!isUnfollowableLink(target)) return false;
		const posixTarget = toPosix(target);
		if (!this.unfollowed.has(posixTarget)) {
			this.unfollowed.add(posixTarget);
			if (this.ready)
				this.fireEvent(
					FileChangeType.ADDED,
					target,
					FileType.SymbolicLink
				);
		}
		return true;
	}

	private dropRemovedLinks(): void {
		for (const link of this.unfollowed) {
			if (isSymbolicLink(link)) continue;
			this.unfollowed.delete(link);
			this.fireEvent(FileChangeType.DELETED, link, FileType.SymbolicLink);
		}
	}

	private fireEvent(
		type: FileChangeType,
		rawPath: string,
		fileType: FileType,
		replaced?: boolean
	): void {
		if (this.closed) return;
		this.fire({
			type,
			path: toPosix(rawPath),
			fileType,
			...(replaced && { replaced }),
		});
	}
}

/**
 * chokidar forgets its throttle timers on close without clearing them, which
 * keeps the process alive for up to a second.
 */
function clearThrottles(watcher: chokidar.FSWatcher): void {
	const { _throttled: throttled } = watcher as unknown as {
		readonly _throttled?: ReadonlyMap<
			string,
			ReadonlyMap<string, { clear(): unknown }>
		>;
	};
	for (const actions of throttled?.values() ?? [])
		for (const { clear } of [...actions.values()]) clear();
}

/**
 * chokidar's open watches. It keeps a path it was handed with forward slashes,
 * and one it found itself as the system writes it; `unwatch` closes only the
 * first.
 */
function closersOf(
	watcher: chokidar.FSWatcher
): Map<string, readonly (() => void)[]> {
	return (
		watcher as unknown as {
			readonly _closers: Map<string, readonly (() => void)[]>;
		}
	)._closers;
}

/**
 * Whether chokidar opened a watch on `target`; while it adds one again, it
 * already lists it as watched.
 */
function isOpen(watcher: chokidar.FSWatcher, target: string): boolean {
	return closersOf(watcher).has(target);
}

function closeWatches(watcher: chokidar.FSWatcher, target: string): void {
	const closers = closersOf(watcher);
	for (const key of [path.normalize(target), toPosix(target)]) {
		const open = closers.get(key) ?? [];
		closers.delete(key);
		for (const close of open) close();
	}
}

function isWatched(
	watched: Record<string, string[]>,
	target: string,
	fileType: FileType
): boolean {
	return fileType === FileType.Directory
		? watched[target] !== undefined
		: watched[path.dirname(target)]?.includes(path.basename(target)) ===
				true;
}

function isUnder(error: Error, dirs: readonly string[]): boolean {
	const failed = (error as NodeJS.ErrnoException).path;
	return (
		failed !== undefined &&
		dirs.some((dir) => containsPath(toPosix(dir), toPosix(failed)))
	);
}

function identityOf(target: string): string | undefined {
	const stats = statOf(target);
	return stats && identityIn(stats);
}

function identityIn({ ino, birthtimeMs }: fs.Stats): string {
	return `${ino}:${birthtimeMs}`;
}

// Windows refuses a stat on a file it is deleting, and a folder made
// unreadable refuses one everywhere: either reads as missing until it settles.
function statOf(target: string): fs.Stats | undefined {
	try {
		return fs.statSync(target, { throwIfNoEntry: false });
	} catch {
		return undefined;
	}
}

function isSymbolicLink(target: string): boolean {
	try {
		return fs.lstatSync(target).isSymbolicLink();
	} catch {
		return false;
	}
}
