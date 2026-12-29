import { Sequencer } from "../../base/async.js";
import { PathSet, selfAndAncestors } from "../../base/path.js";
import {
	isError,
	newDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileChange,
	FileChangeType,
} from "../../platform/file-system/file-changes.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import {
	LoadedConfig,
	WrittenMount,
	isFailed,
	isWritten,
} from "../write/write.js";
import { MountPlaces } from "./mount-places.js";
import { RewriteReport } from "./watch-service.js";

interface LostMount extends WrittenMount {
	readonly isBack: boolean;
	/** Whether a folder that holds it is back, which may be all that is said. */
	readonly mayBeBack: boolean;
}

export class WatchedConfig {
	private readonly rewrites = new Sequencer();
	private pending = 0;
	private _latest: LoadedConfig | undefined;
	private readFiles = new PathSet([]);
	private readPaths: readonly string[] = [];
	private mounts: readonly WrittenMount[] = [];
	private gone = new Set<string>();
	private back = new Set<string>();

	constructor(private readonly places: MountPlaces) {}

	reads(file: string): boolean {
		return this.readFiles.has(file);
	}

	get files(): readonly string[] {
		return this.readPaths;
	}

	queue<T>(rewrite: () => Promise<T>): Promise<T> {
		this.pending++;
		const queued = this.rewrites.queue(rewrite);
		const done = () => {
			this.pending--;
		};
		void queued.then(done, done);
		return queued;
	}

	get latest(): LoadedConfig | undefined {
		return this._latest;
	}

	get failing(): boolean {
		return this.latest !== undefined && isFailed(this.latest);
	}

	// Rojo reads again an optional $path that vanished only when the project
	// file's content changes, and a mount can vanish and return while the old
	// project file stands, so the first write after a stopped one is forced.
	get stopped(): boolean {
		return this.latest !== undefined && !isWritten(this.latest);
	}

	get readsKnown(): boolean {
		return this.latest !== undefined && this.pending === 0 && !this.failing;
	}

	saw({ type, path }: FileChange): void {
		if (type === FileChangeType.DELETED) this.gone.add(path);
		if (type === FileChangeType.ADDED) this.back.add(path);
	}

	// Rojo reads a mounted path that vanished and came back only when the
	// project file is written again, even with the same content.
	private get lostMounts(): LostMount[] {
		if (this.gone.size === 0) return [];
		const gone = new PathSet(this.gone);
		const back = new PathSet(this.back);
		const reaches = (paths: PathSet, mounted: string) =>
			[...selfAndAncestors(mounted)].some((path) => paths.has(path));
		return this.mounts
			.filter(({ path }) => reaches(gone, path))
			.map((mount) => ({
				...mount,
				isBack: back.has(mount.path),
				mayBeBack: reaches(back, mount.path),
			}));
	}

	mountReturned(): boolean {
		if (this.stopped) return false;
		const returned = this.lostMounts.some(({ mayBeBack }) => mayBeBack);
		if (!returned) this.back.clear();
		return returned;
	}

	/** The mounts that came back unseen, once they have settled. */
	settleMounts(hadEvents: boolean): FileChange[] {
		return this.stopped ? [] : this.places.settle(hadEvents);
	}

	/** Whether the write that begins puts back a mount that vanished. */
	beginWrite(makesPlaceholders: boolean): boolean {
		this.places.look(true);
		const lost = this.lostMounts.map((mount) => ({
			...mount,
			isMade: makesPlaceholders && mount.placeheld,
		}));
		this.gone = new Set(
			lost
				.filter(({ isBack, isMade }) => !isBack && !isMade)
				.map(({ path }) => path)
		);
		this.back = new Set();
		return (
			this.places.hasUnread ||
			lost.some(({ mayBeBack, isMade }) => mayBeBack || isMade)
		);
	}

	rebase(config: ResolvedConfig): void {
		if (this._latest && this._latest.config !== config)
			this._latest = this._latest.withConfig(config);
	}

	finished(outcome: LoadedConfig): RewriteReport {
		const before = this.latest?.diagnostics ?? [];
		const unreported = newDiagnostics(before, outcome.diagnostics);
		const fixed = isFailed(outcome)
			? []
			: newDiagnostics(outcome.diagnostics, before).filter(
					(gone) =>
						!unreported.some(
							({ code, resource }) =>
								code === gone.code && resource === gone.resource
						)
				);
		this._latest = outcome;
		if (!isFailed(outcome)) {
			this.readFiles = new PathSet(outcome.readFiles);
			this.readPaths = outcome.readFiles;
		}
		if (isWritten(outcome)) {
			this.mounts = outcome.mounts;
			this.places.written(outcome);
		}
		return {
			outcome,
			unreported,
			repeated: outcome.diagnostics.filter(
				(diagnostic) => !unreported.includes(diagnostic)
			),
			fixed,
			repeatedFailure: isFailed(outcome) && !unreported.some(isError),
		};
	}
}
