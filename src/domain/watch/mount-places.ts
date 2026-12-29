import { toPosix } from "../../base/path.js";
import {
	FileChange,
	FileChangeType,
} from "../../platform/file-system/file-changes.js";
import { FileType } from "../../platform/file-system/file-system-service.js";
import { ANY_FILE, Watcher } from "../../platform/watcher/watcher.js";
import { WrittenConfig } from "../write/write.js";

// The watcher takes up to two looks of its own to report a folder it lost.
const QUIET_LOOKS = 2;

interface MountPlace {
	readonly isWatched: boolean;
	readonly read: string | undefined;
	readonly now: string | undefined;
}

/**
 * The folder at each path the project file mounts. The watcher doesn't look
 * outside the source and compiled paths, and on macOS it can miss that another
 * folder took the place of one inside them.
 */
export class MountPlaces {
	private places = new Map<string, MountPlace>();
	private hasNews = false;
	private quietLooks = 0;

	constructor(
		private readonly watcher: Pick<Watcher, "identityOf">,
		private readonly isWatched: (path: string) => boolean
	) {}

	/** Whether Rojo has yet to read a folder that took the place of another. */
	get hasUnread(): boolean {
		return this.unread.length > 0;
	}

	/**
	 * Looks at the mounts that can have changed, and says whether one did: a
	 * watched one can only after an event, or while it is gone.
	 */
	look(hadEvents: boolean): boolean {
		let found = false;
		for (const [path, place] of this.places) {
			if (place.isWatched && !hadEvents && place.now !== undefined)
				continue;
			const now = this.watcher.identityOf(path);
			if (now === place.now) continue;
			found = true;
			this.places.set(path, {
				...place,
				now,
				read: now === undefined ? undefined : place.read,
			});
		}
		return found;
	}

	/**
	 * What Rojo has yet to read, once nothing has changed for a while, so a git
	 * switch or a compiler that takes its time costs one write.
	 */
	settle(hadEvents: boolean): FileChange[] {
		const found = this.look(hadEvents);
		this.hasNews ||= found;
		this.quietLooks = found || hadEvents ? 0 : this.quietLooks + 1;
		if (!this.hasNews || this.quietLooks < QUIET_LOOKS) return [];
		this.hasNews = false;
		return this.unread;
	}

	written({ config, kind, mounts }: WrittenConfig): void {
		const before = this.places;
		this.places = new Map();
		// A write leaves an adopted project file as it is.
		if (config.isAdopted) return;
		for (const { path } of mounts) {
			const isWatched = this.isWatched(path);
			const known = before.get(path);
			if (known && kind === "unchanged") {
				this.places.set(path, { ...known, isWatched });
				continue;
			}
			const now = known?.now ?? this.watcher.identityOf(path);
			if (isWatched && now === ANY_FILE) continue;
			this.places.set(path, { isWatched, read: now, now });
		}
	}

	private get unread(): FileChange[] {
		return [...this.places].flatMap(([path, { now, read }]) =>
			now === undefined || now === read
				? []
				: [
						{
							type: FileChangeType.ADDED,
							path: toPosix(path),
							fileType:
								now === ANY_FILE
									? FileType.File
									: FileType.Directory,
						},
					]
		);
	}
}
