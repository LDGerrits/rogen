import { isGlobsetMatch, negationOf } from "../../base/glob.js";
import {
	contains,
	isInside,
	PathSet,
	relativeTo,
	toPosix,
} from "../../base/path.js";
import { RunOnceScheduler, Sequencer } from "../../base/async.js";
import { AbstractDisposable } from "../../base/disposable.js";
import { ErrorUtils, onUnexpectedError } from "../../base/errors.js";
import { Emitter, Event } from "../../base/event.js";
import { Result, tryWithAsync } from "../../base/result.js";
import {
	FileChange,
	FileChangeType,
	normalizeFileChanges,
} from "../../platform/file-system/file-changes.js";
import { isDirectoryType } from "../../platform/file-system/file-system-service.js";
import {
	IndexService,
	Listing,
} from "../../platform/file-system/index-service.js";
import { Watcher } from "../../platform/watcher/watcher.js";
import { WriteSet } from "../write/write.js";
import { WriteService } from "../write/write-service.js";
import { ConfigNotice, ReloadableSelection } from "../config/config-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { ChangeBatcher } from "./change-batcher.js";
import { MountPlaces } from "./mount-places.js";
import { WatchedConfig } from "./watched-config.js";
import { WatchPlan } from "./watch-plan.js";
import {
	RewriteReport,
	WatchCause,
	WatchSession,
	WatchUpdate,
	ChangeBurst,
} from "./watch-service.js";

const MOUNT_CHECK_MS = 500;

export class CoreWatchSession
	extends AbstractDisposable
	implements WatchSession
{
	private readonly _onDidUpdate = this._register(new Emitter<WatchUpdate>());
	readonly onDidUpdate: Event<WatchUpdate> = this._onDidUpdate.event;

	private readonly _onDidError = this._register(new Emitter<Error>());
	readonly onDidError: Event<Error> = this._onDidError.event;

	private readonly batcher: ChangeBatcher;
	private readonly compiledBatcher: ChangeBatcher;
	private readonly rounds = new Sequencer();
	private readonly updates = new Sequencer();
	private readonly watched = new Map<string, WatchedConfig>();
	private readonly pending = new Set<Promise<unknown>>();
	private phase: "idle" | "started" | "stopping" = "idle";
	private notices: ConfigNotice[] = [];
	private plan: WatchPlan;
	private listing = Listing.EMPTY;
	private relistNext = false;
	private hadEvents = false;
	private readonly mountCheck = this._register(
		new RunOnceScheduler(() => this.checkMounts(), MOUNT_CHECK_MS)
	);
	private activeWatch = "";
	private stopped: Promise<void> | undefined;

	constructor(
		private readonly selection: ReloadableSelection,
		private writeSet: WriteSet,
		@Watcher private readonly watcher: Watcher,
		@IndexService private readonly indexService: IndexService,
		@WriteService private readonly writeService: WriteService
	) {
		super();
		this.batcher = this._register(new ChangeBatcher());
		this.compiledBatcher = this._register(
			new ChangeBatcher({ burstThreshold: Infinity })
		);
		this.plan = new WatchPlan(this.selection.configs);
		for (const entry of this.selection.entries)
			if (entry.status === "broken")
				this.notices.push({
					kind: "broken",
					file: entry.file,
					errors: entry.errors,
					keptLastValid: false,
				});
	}

	get configs(): readonly ResolvedConfig[] {
		return this.writeSet.configs;
	}

	hasPathMatching(base: string, glob: string): boolean {
		const { body } = negationOf(glob);
		for (const [directory, entries] of this.listing.directories)
			for (const name of entries.keys()) {
				const path = `${directory}/${name}`;
				if (
					isInside(path, base) &&
					isGlobsetMatch(toPosix(relativeTo(base, path)), body)
				)
					return true;
			}
		return false;
	}

	async start(): Promise<Result<void, Error>> {
		if (this.phase !== "idle") throw new Error("A watch starts once.");
		this.phase = "started";
		this._register(
			this.watcher.onDidChangeFile((changes) => {
				const compiled: FileChange[] = [];
				const others: FileChange[] = [];
				this.hadEvents = true;
				for (const change of changes) this.noteMounts(change);
				for (const change of this.dropSourceUpdates(changes))
					(this.plan.isCompiled(change.path)
						? compiled
						: others
					).push(change);
				if (others.length > 0) this.batcher.queueEvents(others);
				if (compiled.length > 0)
					this.compiledBatcher.queueEvents(compiled);
			})
		);
		this._register(
			this.batcher.onDidEmitChanges((changes) =>
				this.queueRound(() => this.onChanges(changes))
			)
		);
		this._register(
			this.compiledBatcher.onDidEmitChanges((changes) =>
				this.queueRound(() => this.onCompiledChanges(changes))
			)
		);
		this._register(
			this.batcher.onDidOverflow((burst) =>
				this.queueRound(() => this.onBurst(burst))
			)
		);

		const initialRound = this.rounds.queue(() =>
			tryWithAsync(async () => {
				await this.watchPlan();
				void this.announce(
					{ kind: "initial" },
					this.selection.configs.map(({ projectFile }) =>
						this.queueRewrite(projectFile)
					)
				);
				this.mountCheck.schedule();
			})
		);
		this.track(initialRound);
		return initialRound;
	}

	async refresh(): Promise<void> {
		let announced: Promise<void> | undefined;
		const listed = this.rounds.queue(
			this.guarded(async () => {
				this.listing = await this.indexService.list(this.plan.roots);
				this.relistNext = true;
				announced = this.announce(
					{ kind: "refresh" },
					this.selection.configs.map(({ projectFile }) =>
						this.queueRewrite(projectFile)
					)
				);
			})
		);
		this.track(listed);
		await listed;
		await announced;
	}

	stop(): Promise<void> {
		this.phase = "stopping";
		this.mountCheck[Symbol.dispose]();
		this.stopped ??= (async () => {
			await Promise.allSettled([...this.pending]);
			await this.watcher.stop();
		})();
		return this.stopped;
	}

	override [Symbol.dispose](): void {
		this.stop().catch(onUnexpectedError);
		super[Symbol.dispose]();
	}

	private dropSourceUpdates(changes: readonly FileChange[]): FileChange[] {
		const watched = [...this.watched.values()];
		if (
			this.selection.configs.some(
				({ projectFile }) => !this.watched.get(projectFile)?.readsKnown
			)
		) {
			return changes.filter((change) => this.isWatched(change.path));
		}
		return changes.filter(
			(change) =>
				this.isWatched(change.path) &&
				(change.type !== FileChangeType.UPDATED ||
					this.plan.isCompiled(change.path) ||
					this.selection.reads(change.path) ||
					watched.some((config) => config.reads(change.path)))
		);
	}

	private isWatched(file: string): boolean {
		return (
			!this.selection.followedFolder ||
			this.selection.concerns(file) ||
			this.selection.reads(file) ||
			this.readByWrite(file) ||
			this.plan.watches(file) ||
			this.plan.isCompiled(file)
		);
	}

	private noteMounts(change: FileChange): void {
		if (change.type === FileChangeType.UPDATED) return;
		for (const projectFile of [
			...this.plan.projectsFor(change.path),
			...this.plan.compiledFor(change.path),
		])
			this.watched.get(projectFile)?.saw(change);
	}

	private checkMounts(): void {
		this.mountCheck.schedule();
		if (this.pending.size > 0) return;
		const { hadEvents } = this;
		this.hadEvents = false;
		const returned = [...this.watched]
			.map(([projectFile, config]) => ({
				projectFile,
				changes: config.settleMounts(hadEvents),
			}))
			.filter(({ changes }) => changes.length > 0);
		if (returned.length === 0) return;
		const changes = normalizeFileChanges(
			returned.flatMap((each) => each.changes)
		);
		const folders = changes.filter(({ fileType }) =>
			isDirectoryType(fileType)
		).length;
		this.queueRound(async () => {
			void this.announce(
				{
					kind: "change",
					sourceFiles: changes.length - folders,
					folders,
					configFiles: [],
					reloaded: false,
				},
				returned.map(({ projectFile }) =>
					this.queueFor(projectFile, (config) =>
						this.rewrite(config, projectFile, false, true)
					)
				),
				changes
			);
		});
	}

	private async rewrite(
		watched: WatchedConfig,
		projectFile: string,
		force: boolean,
		compiledPathChanged = false
	): Promise<RewriteReport | undefined> {
		if (!this.writeSet.configOf(projectFile)) return undefined;
		const remounts = watched.beginWrite(!compiledPathChanged);
		const report = watched.finished(
			await this.writeService.rewrite(
				this.writeSet,
				projectFile,
				this.listing,
				compiledPathChanged ? undefined : watched.latest,
				{
					force: force || remounts || watched.stopped,
					leavesCompiledPath: compiledPathChanged,
				}
			)
		);
		if (this.watchKey() !== this.activeWatch)
			this.queueRound(() => this.rewatch());
		return report;
	}

	private async recheck(
		watched: WatchedConfig,
		projectFile: string,
		changes: readonly FileChange[]
	): Promise<RewriteReport | undefined> {
		const { latest } = watched;
		if (!latest || !this.writeSet.configOf(projectFile)) return undefined;
		if (watched.mountReturned())
			return this.rewrite(watched, projectFile, false, true);
		const outcome = await this.writeService.recheck(
			this.writeSet,
			projectFile,
			this.listing,
			latest,
			changes
		);
		if (outcome === latest) return undefined;
		const report = watched.finished(outcome);
		return report.unreported.length > 0 || report.fixed.length > 0
			? report
			: undefined;
	}

	private guarded<T>(task: () => Promise<T>): () => Promise<T | undefined> {
		return async () => {
			if (this.phase === "stopping") return undefined;
			try {
				return await task();
			} catch (error) {
				this._onDidError.fire(ErrorUtils.fromUnknown(error));
				return undefined;
			}
		};
	}

	private track(queued: Promise<unknown>): void {
		this.pending.add(queued);
		const done = () => {
			this.pending.delete(queued);
		};
		void queued.then(done, done);
	}

	private queueRewrite(
		projectFile: string,
		force = false
	): Promise<RewriteReport | undefined> {
		return this.queueFor(projectFile, (config) =>
			this.rewrite(config, projectFile, force)
		);
	}

	private queueRecheck(
		projectFile: string,
		changes: readonly FileChange[]
	): Promise<RewriteReport | undefined> {
		return this.queueFor(projectFile, (config) =>
			this.recheck(config, projectFile, changes)
		);
	}

	private queueFor(
		projectFile: string,
		task: (config: WatchedConfig) => Promise<RewriteReport | undefined>
	): Promise<RewriteReport | undefined> {
		let watched = this.watched.get(projectFile);
		if (!watched) {
			watched = new WatchedConfig(
				new MountPlaces(
					this.watcher,
					(mount) =>
						this.plan.watches(mount) || this.plan.isCompiled(mount)
				)
			);
			this.watched.set(projectFile, watched);
		}
		const config = watched;
		const queued = config.queue(this.guarded(() => task(config)));
		this.track(queued);
		return queued;
	}

	private queueRound(task: () => Promise<void>): void {
		this.track(this.rounds.queue(this.guarded(task)));
	}

	private announce(
		cause: WatchCause,
		results: readonly Promise<RewriteReport | undefined>[],
		changes: readonly FileChange[] = []
	): Promise<void> {
		const at = new Date();
		const notices = this.notices.splice(0);
		if (notices.length === 0 && results.length === 0)
			return Promise.resolve();
		const announced = this.updates.queue(async () => {
			const reports = (await Promise.all(results)).filter(
				(report) => report !== undefined
			);
			if (notices.length === 0 && reports.length === 0) return;
			this._onDidUpdate.fire({
				at,
				cause,
				changes,
				notices,
				reports,
			});
		});
		this.track(announced);
		return announced;
	}

	private get shallowDirs(): string[] {
		return this.selection.followedFolder
			? [this.selection.followedFolder]
			: [];
	}

	private watchPaths(): string[] {
		return [
			...this.selection.files,
			...this.plan.roots,
			...this.plan.compiledRoots,
			...this.outsideFilesRead(),
		];
	}

	private watchedReading(changes: readonly FileChange[]): string[] {
		return [...this.watched]
			.filter(([, config]) =>
				changes.some((change) => config.reads(change.path))
			)
			.map(([projectFile]) => projectFile);
	}

	private readByWrite(file: string): boolean {
		return [...this.watched.values()].some((config) => config.reads(file));
	}

	private outsideFilesRead(): string[] {
		const dirs = [...this.plan.roots, ...this.plan.compiledRoots];
		const configs = new PathSet(this.selection.files);
		return [
			...new Set(
				[...this.watched.values()].flatMap((config) => config.files)
			),
		]
			.filter(
				(file) =>
					!configs.has(file) &&
					!dirs.some((dir) => contains(dir, file))
			)
			.sort();
	}

	// JSON.stringify drops a RegExp's source, so patterns are stringified
	// explicitly.
	private watchKey(): string {
		return JSON.stringify([
			this.watchPaths(),
			this.shallowDirs,
			this.plan.ignored.map(String),
		]);
	}

	private async rewatch(): Promise<void> {
		const key = this.watchKey();
		await this.watcher.watch(this.watchPaths(), {
			ignored: [...this.plan.ignored],
			shallow: this.shallowDirs,
			reportsUnreadable: this.plan.roots,
		});
		this.activeWatch = key;
	}

	private async watchPlan(): Promise<void> {
		await this.rewatch();
		this.listing = await this.indexService.list(this.plan.roots);
	}

	private async refreshPlan(): Promise<boolean> {
		this.plan = new WatchPlan(this.selection.configs);
		if (this.watchKey() === this.activeWatch) return false;
		await this.watchPlan();
		return true;
	}

	private refreshSet(): void {
		this.writeSet = new WriteSet(this.selection.configs);
	}

	private forgetRemoved(): void {
		const current = new Set(
			this.selection.configs.map(({ projectFile }) => projectFile)
		);
		for (const projectFile of this.watched.keys())
			if (!current.has(projectFile)) this.watched.delete(projectFile);
	}

	private rebaseUnchanged(reloaded: ReadonlySet<string>): void {
		for (const config of this.selection.configs)
			if (!reloaded.has(config.file))
				void this.queueFor(config.projectFile, async (watched) => {
					watched.rebase(config);
					return undefined;
				});
	}

	private async reloadConfigs(
		files: readonly string[]
	): Promise<readonly string[]> {
		const { changed, notices } = await this.selection.reload(files);
		this.notices.push(...notices);
		return changed;
	}

	private async applyConfigChanges(files: readonly string[]): Promise<{
		reloaded: string[];
		reindexed: boolean;
	}> {
		const reloaded = new Set<string>();
		let reindexed = false;
		let toReload = files;
		for (;;) {
			for (const file of await this.reloadConfigs(toReload)) {
				reloaded.add(file);
			}
			if (!(await this.refreshPlan())) break;
			reindexed = true;
			toReload = [...this.selection.files];
		}
		this.refreshSet();
		this.forgetRemoved();
		this.rebaseUnchanged(reloaded);
		return { reloaded: [...reloaded], reindexed };
	}

	private async index(changes: readonly FileChange[]): Promise<void> {
		if (this.relistNext) {
			this.relistNext = false;
			this.listing = await this.indexService.list(this.plan.roots);
		} else {
			this.listing = await this.indexService.update(
				this.listing,
				changes
			);
		}
	}

	private async onChanges(changes: FileChange[]): Promise<void> {
		const configFiles = changes
			.map((change) => change.path)
			.filter((file) => this.selection.concerns(file));

		let reloaded: string[] = [];
		let reindexed = false;
		if (configFiles.length > 0) {
			({ reloaded, reindexed } =
				await this.applyConfigChanges(configFiles));
		}

		const sourceChanges = changes.filter((change) =>
			this.plan.watches(change.path)
		);
		if (sourceChanges.length > 0) await this.index(sourceChanges);

		const metaChanged = new Set(
			sourceChanges
				.filter(
					({ type, path: file }) =>
						type !== FileChangeType.UPDATED &&
						/\.meta\.jsonc?$/.test(file)
				)
				.flatMap(({ path: file }) => this.plan.projectsFor(file))
		);
		const affected = new Set([
			...this.watchedReading(changes),
			...this.selection.configs
				.filter(({ file }) => reindexed || reloaded.includes(file))
				.map(({ projectFile }) => projectFile),
			...sourceChanges.flatMap((change) =>
				this.plan.projectsFor(change.path)
			),
		]);
		void this.announce(
			{
				kind: "change",
				sourceFiles: sourceChanges.filter(
					({ fileType }) => !isDirectoryType(fileType)
				).length,
				folders: sourceChanges.filter(({ fileType }) =>
					isDirectoryType(fileType)
				).length,
				configFiles,
				reloaded: reloaded.length > 0,
			},
			[...affected].map((file) =>
				this.queueRewrite(file, metaChanged.has(file))
			),
			sourceChanges
		);
	}

	private async onCompiledChanges(changes: FileChange[]): Promise<void> {
		const indexed = changes.filter((change) =>
			this.plan.watches(change.path)
		);
		if (indexed.length > 0) await this.index(indexed);
		const projects = new Set(
			changes.flatMap((change) => this.plan.compiledFor(change.path))
		);
		void this.announce(
			{ kind: "compiled", files: changes.length },
			[...projects].map((file) =>
				this.queueRecheck(
					file,
					changes.filter((change) =>
						this.plan.compiledFor(change.path).includes(file)
					)
				)
			),
			changes
		);
	}

	private async onBurst(burst: ChangeBurst): Promise<void> {
		const { reindexed } = await this.applyConfigChanges([
			...this.selection.files,
		]);
		if (!reindexed)
			this.listing = await this.indexService.list(this.plan.roots);
		void this.announce(
			{ kind: "burst", ...burst },
			this.selection.configs.map(({ projectFile }) =>
				this.queueRewrite(projectFile)
			)
		);
	}
}
