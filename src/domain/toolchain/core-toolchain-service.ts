import path from "path";
import { selfAndAncestors } from "../../base/path.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { Luau } from "./luau.js";
import { TestRunnerDetector } from "./test-runner-detector.js";
import {
	RobloxTsCompiler,
	RobloxTsDetector,
	RobloxTsScopeReader,
} from "./roblox-ts.js";
import {
	CompiledFolder,
	CompilerScope,
	Darklua,
	DetectedWorkspace,
	SyncTool,
} from "./toolchain.js";
import { ToolManifest } from "./tool-manifest.js";
import { ToolchainService } from "./toolchain-service.js";
import { WorkspaceDetector } from "./workspace-detector.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

export class CoreToolchainService implements ToolchainService {
	declare readonly _serviceBrand: undefined;

	readonly syncTools: readonly SyncTool[] = [
		Darklua.SYNC_TOOL,
		RobloxTsCompiler.SYNC_TOOL,
	];
	private readonly detector: WorkspaceDetector;
	private readonly scopeReader: RobloxTsScopeReader;

	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.detector = instantiationService.createInstance(
			WorkspaceDetector,
			new Luau(),
			[instantiationService.createInstance(RobloxTsDetector)],
			instantiationService.createInstance(TestRunnerDetector)
		);
		this.scopeReader =
			instantiationService.createInstance(RobloxTsScopeReader);
	}

	compilerScope(compiled: CompiledFolder): Promise<CompilerScope> {
		return this.scopeReader.scopeOf(compiled);
	}

	detect(directory: string): Promise<DetectedWorkspace> {
		return this.detector.detect(directory);
	}

	async readManifests(directory: string): Promise<readonly ToolManifest[]> {
		const manifests: ToolManifest[] = [];
		for (const dir of selfAndAncestors(directory)) {
			for (const fileName of ToolManifest.FILE_NAMES) {
				const file = path.join(dir, fileName);
				if (!(await this.fileSystemService.exists(file))) continue;
				const manifest = await this.manifestAt(file);
				if (manifest) manifests.push(manifest);
			}
		}
		return manifests;
	}

	private async manifestAt(file: string): Promise<ToolManifest | undefined> {
		try {
			return ToolManifest.parse(
				file,
				await this.fileSystemService.readFile(file)
			);
		} catch {
			return undefined;
		}
	}
}
