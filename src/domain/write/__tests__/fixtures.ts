import path from "path";
import { toPosix } from "../../../base/path.js";
import { Result, err, ok } from "../../../base/result.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { CoreIndexService } from "../../../platform/file-system/core-index-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import {
	IndexReader,
	IndexService,
	Listing,
} from "../../../platform/file-system/index-service.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	ResolvedConfigSpec,
	mockConfig,
	selectionOf,
} from "../../config/__tests__/mock-config-service.js";
import { expectRojoProject } from "../../rojo/__tests__/rojo-schema.js";
import { RojoProjectFile } from "../../rojo/rojo-project.js";
import { SyncTool } from "../../toolchain/toolchain.js";
import {
	WriteService,
	ConfigLocations,
	LocateQuery,
} from "../write-service.js";
import {
	PipelineRun,
	PreparedConfig,
	WritePipeline,
	diagnosticsOf,
} from "../write-pipeline.js";
import { CoreWriteService } from "../core-write-service.js";
import { Placement } from "../placement.js";
import { Placer } from "../placer.js";
import { RoutedFile } from "../router.js";
import { toolchainOf } from "../../toolchain/__tests__/toolchain-of.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { ToolchainService } from "../../toolchain/toolchain-service.js";
import { ConfigService } from "../../config/config-service.js";
import { ConfigChecks } from "../../config/config-checks.js";
import { CoreConfigService } from "../../config/core-config-service.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { SyncDescriptor } from "../../../platform/instantiation/sync-descriptor.js";

export const { syncTools } = toolchainOf(new MemoryFileSystemService());

export const preparedOf = (
	run: PipelineRun
): Result<PreparedConfig, DiagnosticsError> =>
	run.stoppedAt === "end"
		? ok(run.prepared)
		: err(new DiagnosticsError([...diagnosticsOf(run)]));

export const placeFiles = (
	index: IndexReader,
	config: ResolvedConfig,
	tools: readonly SyncTool[]
) => new Placer(index, config, tools).place();

export const pipelineOf = (
	fs: FileSystemService,
	index: IndexReader,
	extraTools: readonly SyncTool[] = []
) =>
	instantiationOf(
		[FileSystemService, fs],
		[EnvironmentService, new MockEnvironmentService("/repo")],
		[ToolchainService, toolchainOf(fs)],
		[
			ConfigService,
			new SyncDescriptor(CoreConfigService, [new ConfigChecks()]),
		]
	).createInstance(WritePipeline, index, [...syncTools, ...extraTools]);

export const writeServiceOf = (
	fs: FileSystemService,
	index: IndexService | SyncDescriptor<IndexService> = new SyncDescriptor(
		CoreIndexService
	),
	extraTools: readonly SyncTool[] = [],
	configService:
		ConfigService | SyncDescriptor<ConfigService> = new SyncDescriptor(
		CoreConfigService,
		[new ConfigChecks()]
	),
	cwd = "/repo"
) =>
	instantiationOf(
		[FileSystemService, fs],
		[EnvironmentService, new MockEnvironmentService(cwd)],
		[IndexService, index],
		[
			ToolchainService,
			Object.assign(toolchainOf(fs), {
				syncTools: [...syncTools, ...extraTools],
			}),
		],
		[ConfigService, configService],
		[WriteService, new SyncDescriptor(CoreWriteService)]
	).invokeFunction((accessor) => accessor.get(WriteService));

export async function locateIn(
	writeService: WriteService,
	config: ResolvedConfig,
	targets?: LocateQuery
): Promise<Result<ConfigLocations, DiagnosticsError>> {
	const located = await writeService.locate(selectionOf(config), targets);
	return located.map(({ configs: [locations] }) => locations);
}

export const abs = (...segments: string[]): string =>
	path.resolve("/repo", ...segments);

export const absPosix = (...segments: string[]): string =>
	toPosix(abs(...segments));

export const configOf = (overrides: ResolvedConfigSpec = {}): ResolvedConfig =>
	mockConfig({
		file: abs("default.rogen.json"),
		sourcePaths: [abs("src")],
		routes: { "*": "ReplicatedStorage" },
		...overrides,
	});

export async function writeFiles(
	fs: MemoryFileSystemService,
	...paths: string[]
): Promise<void> {
	for (const file of paths) await fs.writeFile(abs(file), "");
}

export function indexOf(
	fs: MemoryFileSystemService,
	sourcePaths: readonly string[]
): Promise<Listing> {
	return new CoreIndexService(fs).list(sourcePaths);
}

async function withSourceFolders(
	fs: MemoryFileSystemService,
	config: ResolvedConfig
): Promise<void> {
	for (const sourcePath of config.sourcePaths)
		if (!(await fs.exists(sourcePath)))
			await fs.createDirectory(sourcePath);
}

export async function prepareAndPlace(
	fs: MemoryFileSystemService,
	config: ResolvedConfig
): Promise<
	Result<PreparedConfig & { placement: Placement }, DiagnosticsError>
> {
	await withSourceFolders(fs, config);
	const index = await indexOf(fs, config.sourcePaths);
	const pipeline = pipelineOf(fs, index);
	const prepared = preparedOf(await pipeline.run(config));
	if (prepared.isErr()) return err(prepared.error);
	const placement = (await pipeline.place(config)).unwrap();
	return ok({ ...prepared.value, placement });
}

export const placedLines = (files: readonly RoutedFile[]): string[] =>
	files.map(
		(file) =>
			`${file.entry.source.slice(abs("src").length + 1)} -> ${file.instancePath.join("/")}`
	);

export const ROUTER_ROUTES = {
	ReplicatedFirst: "ReplicatedFirst",
	server: "ServerScriptService",
	client: "StarterPlayer/StarterPlayerScripts",
	"*": "ReplicatedStorage/shared",
};

export async function routeFiles(
	fs: MemoryFileSystemService,
	overrides: ResolvedConfigSpec = {},
	sourcePaths: readonly string[] = [abs("src")]
) {
	return (
		await prepareAndPlace(
			fs,
			configOf({
				routes: ROUTER_ROUTES,
				sourcePaths: [...sourcePaths],
				...overrides,
			})
		)
	).map(({ placement, projectFile, findings: { warnings } }) => ({
		placement,
		routed: placement.routed,
		files: placement.files,
		leftOut: placement.leftOut,
		globIgnorePaths: projectFile.globIgnorePaths,
		unrouted: placement.leftOut
			.withStatus("unrouted")
			.map(([source]) => source),
		warnings,
	}));
}

export const FOLDER = { $className: "Folder", $ignoreUnknownInstances: false };

export const optional = (target: string) => ({ optional: target });

export async function assembleResultOf(
	fs: MemoryFileSystemService,
	overrides: ResolvedConfigSpec = {},
	extraTools: readonly SyncTool[] = []
) {
	const config = configOf(overrides);
	await withSourceFolders(fs, config);
	const index = await indexOf(fs, config.sourcePaths);
	return preparedOf(await pipelineOf(fs, index, extraTools).run(config));
}

export const expectWrittenProject = (file: RojoProjectFile): void =>
	expectRojoProject({ name: "project", ...file });

export async function assembleFilesOf(
	fs: MemoryFileSystemService,
	overrides: ResolvedConfigSpec = {},
	extraTools: readonly SyncTool[] = []
) {
	const output = (await assembleResultOf(fs, overrides, extraTools)).unwrap();
	expectWrittenProject(output.projectFile);
	return {
		projectFile: output.projectFile,
		warnings: output.findings.warnings,
	};
}
