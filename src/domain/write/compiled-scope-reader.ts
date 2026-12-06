import { PathSet, joinPosix, toPosix } from "../../base/path.js";
import {
	FileSystemService,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { IndexReader } from "../../platform/file-system/index-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { CompilerScope, SyncTool } from "../toolchain/toolchain.js";
import { ToolchainService } from "../toolchain/toolchain-service.js";
import { CompiledLayout, placeholderState } from "./compiled-layout.js";

/**
 * The compiler's scope, widened by the sources it wrote anyway: TypeScript
 * compiles an excluded file that an included one imports.
 */
export class CompiledScopeReader {
	constructor(
		private readonly index: IndexReader,
		private readonly tools: readonly SyncTool[],
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@ToolchainService private readonly toolchainService: ToolchainService
	) {}

	async of(config: ResolvedConfig): Promise<CompilerScope> {
		const declared = await this.toolchainService.compilerScope(
			config.compiled
		);
		const layout = new CompiledLayout(config.compiled, this.tools);
		const written: string[] = [];
		for (const sourcePath of config.sourcePaths)
			for (const source of this.filesUnder(toPosix(sourcePath)))
				if (
					!declared.compiles(source) &&
					(await placeholderState(
						this.fileSystemService,
						layout.emittedPath(source)
					)) === "written"
				)
					written.push(source);
		if (written.length === 0) return declared;
		const kept = new PathSet(written);
		return new CompilerScope(
			(source) => declared.compiles(source) || kept.has(source),
			declared.files
		);
	}

	private *filesUnder(dir: string): Generator<string> {
		for (const [name, type] of this.index.getEntries(dir) ?? []) {
			const child = joinPosix(dir, name);
			if (isDirectoryType(type)) yield* this.filesUnder(child);
			else if (isFileType(type)) yield child;
		}
	}
}
