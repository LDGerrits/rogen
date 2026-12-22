import { FileType } from "./file-system-service.js";

export enum FileChangeType {
	ADDED = 1,
	DELETED = 2,
	UPDATED = 3,
}

export interface FileChange {
	readonly type: FileChangeType;
	readonly path: string;
	readonly fileType: FileType;
	/** Whether an update put another file at the path. */
	readonly replaced?: boolean;
}

export function normalizeFileChanges(
	changes: readonly FileChange[]
): FileChange[] {
	const map = new Map<string, FileChange>();
	const firstTypeByPath = new Map<string, FileChangeType>();

	for (const change of changes) {
		const existing = map.get(change.path);

		if (!existing) {
			map.set(change.path, change);
			firstTypeByPath.set(change.path, change.type);
			continue;
		}

		if (
			firstTypeByPath.get(change.path) === FileChangeType.ADDED &&
			change.type === FileChangeType.DELETED
		) {
			map.delete(change.path);
			firstTypeByPath.delete(change.path);
		} else if (
			existing.type === FileChangeType.ADDED &&
			change.type === FileChangeType.UPDATED
		) {
			map.set(change.path, { ...change, type: FileChangeType.ADDED });
		} else {
			map.set(change.path, change);
		}
	}

	return Array.from(map.values());
}
