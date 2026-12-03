import path from "path";
import {
	commonFolderPosix,
	containsPosix,
	isBelowPosix,
	joinPosix,
	normalizeDir,
} from "../../base/path.js";
import { tryWithAsync } from "../../base/result.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

export class ProcessedFolder {
	constructor(
		private readonly directory: string,
		@FileSystemService private readonly reader: FileSystemService
	) {}

	async find(
		sourcePaths: readonly string[],
		mounted: readonly string[],
		taken: readonly string[]
	): Promise<string | undefined> {
		const roots = sourcePaths.map(normalizeDir);
		if (roots.length === 0) return undefined;
		const common = commonFolderPosix(roots);
		const claimed = [...roots, ...taken.map(normalizeDir)];
		const byTop = new Map<string, string[]>();
		for (const target of mounted.map(normalizeDir)) {
			const top = target.split("/")[0];
			if (
				!isBelowPosix(top) ||
				claimed.some(
					(dir) =>
						containsPosix(dir, target) || containsPosix(top, dir)
				)
			)
				continue;
			byTop.set(top, [...(byTop.get(top) ?? []), target]);
		}
		const mirrors: string[] = [];
		for (const [top, targets] of byTop) {
			const mirrored = await Promise.all(
				targets.map((target) => this.mirrors(top, target, common))
			);
			if (mirrored.every(Boolean)) mirrors.push(top);
		}
		return mirrors.length === 1 ? mirrors[0] : undefined;
	}

	private async mirrors(
		top: string,
		target: string,
		common: string
	): Promise<boolean> {
		const rest = path.posix.relative(top, target);
		const counterpart = rest === "" ? common : joinPosix(common, rest);
		if (!(await this.reader.exists(this.at(counterpart)))) return false;
		const [own, theirs] = await Promise.all(
			[target, counterpart].map(async (folder) => {
				const listing = await tryWithAsync(() =>
					this.reader.readDirectory(this.at(folder))
				);
				return listing.isOk()
					? listing.value.map(([name]) => name)
					: [];
			})
		);
		return (
			(rest !== "" && own.length === 0) ||
			own.some((name) => theirs.includes(name))
		);
	}

	private at(relative: string): string {
		return path.join(this.directory, relative);
	}
}
