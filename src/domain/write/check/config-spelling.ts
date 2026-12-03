import path from "path";
import { toPosix } from "../../../base/path.js";
import { ignoresPathCase } from "../../../base/platform.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { OnDiskCase } from "../../../platform/file-system/on-disk-case.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { rojoPathTarget } from "../../rojo/rojo-project.js";

/**
 * Where the file system ignores case, a source path or a mount that spells its
 * folder in another case works, and fails on a system that tells them apart.
 */
export class ConfigSpelling {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async diagnostics(config: ResolvedConfig): Promise<Diagnostic[]> {
		if (!ignoresPathCase) return [];
		const onDisk = new OnDiskCase(this.fileSystemService);
		const configDir = path.dirname(config.file);
		const spelled = [
			...config.sourcePaths.map((target) => ({
				resource: target,
				target,
				what: "source path",
			})),
			...config.project.mountedPaths().map(({ path: mounted }) => ({
				resource: config.file,
				target: path.resolve(
					config.projectDir,
					rojoPathTarget(mounted)
				),
				what: "mount",
			})),
		];
		const found: Diagnostic[] = [];
		const seen = new Set<string>();
		for (const { resource, target, what } of spelled) {
			const relative = path.relative(configDir, target);
			if (
				relative === "" ||
				relative.startsWith("..") ||
				path.isAbsolute(relative)
			)
				continue;
			const names = relative.split(path.sep);
			const tail = (await onDisk.of(target))
				.split(path.sep)
				.slice(-names.length);
			if (tail.join(path.sep) === relative) continue;
			const actual = toPosix(tail.join(path.sep));
			if (seen.has(actual)) continue;
			seen.add(actual);
			found.push(
				warningDiagnostic(
					"scan.portableName",
					{ resource },
					`the ${what} "${toPosix(relative)}" is spelled "${actual}" on disk. That works where the file system ignores case, and fails on one that doesn't, such as Linux. Spell it "${actual}".`
				)
			);
		}
		return found;
	}
}
