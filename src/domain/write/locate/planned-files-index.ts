import path from "path";
import { ancestors, isInside, toPosix } from "../../../base/path.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { IndexReader } from "../../../platform/file-system/index-service.js";
import { FileAt } from "../root-scanner.js";

export class PlannedFilesIndex implements IndexReader {
	private readonly added = new Map<string, Map<string, FileType>>();

	constructor(
		private readonly index: IndexReader,
		sourcePaths: readonly string[],
		paths: readonly string[],
		fileAt: FileAt
	) {
		for (const target of paths) {
			const sourcePath = sourcePaths.find((dir) => isInside(target, dir));
			if (!sourcePath || !fileAt(toPosix(target)).kind) continue;
			if (!index.getEntries(sourcePath)) continue;
			if (this.hasEntry(path.dirname(target), path.basename(target)))
				continue;

			this.add(target, FileType.File);
			for (const dir of ancestors(target)) {
				if (
					dir === sourcePath ||
					this.hasEntry(path.dirname(dir), path.basename(dir))
				)
					break;
				this.add(dir, FileType.Directory);
			}
		}
	}

	isPlanned(target: string): boolean {
		return (
			this.added
				.get(toPosix(path.dirname(target)))
				?.has(path.basename(target)) === true
		);
	}

	getEntries(dir: string): ReadonlyMap<string, FileType> | undefined {
		if (this.index.isUnreadable(dir)) return undefined;
		const base = this.index.getEntries(dir);
		const extra = this.added.get(toPosix(dir));
		return extra ? new Map([...(base ?? []), ...extra]) : base;
	}

	hasEntry(dir: string, name: string): boolean {
		return (
			this.index.hasEntry(dir, name) ||
			this.added.get(toPosix(dir))?.has(name) === true
		);
	}

	getEntryType(dir: string, name: string): FileType | undefined {
		return (
			this.index.getEntryType(dir, name) ??
			this.added.get(toPosix(dir))?.get(name)
		);
	}

	isUnreadable(dir: string): boolean {
		return this.index.isUnreadable(dir);
	}

	private add(entry: string, type: FileType): void {
		const dir = toPosix(path.dirname(entry));
		const entries = this.added.get(dir) ?? new Map<string, FileType>();
		this.added.set(dir, entries.set(path.basename(entry), type));
	}
}
