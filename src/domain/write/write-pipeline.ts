import { Result, err, ok } from "../../base/result.js";
import { Diagnostic, isError } from "../../platform/diagnostics/diagnostic.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { IndexReader } from "../../platform/file-system/index-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { RojoProjectFile } from "../rojo/rojo-project.js";
import { CompilerScope, SyncTool } from "../toolchain/toolchain.js";
import { SyncWarnings, WriteFindings, WriteSummary } from "./write.js";
import { WriteValidator } from "./check/write-validator.js";
import { MissingSourcePaths } from "./check/missing-source-paths.js";
import { MountClashes } from "./check/mount-clashes.js";
import { MetaReader } from "./meta-reader.js";
import { NestedProjects } from "./nested-projects.js";
import { Placement } from "./placement.js";
import { Placer } from "./placer.js";
import { CompiledPathCheck } from "./check/compiled-path-check.js";
import { TreeAssembler } from "./tree-assembler.js";
import { OtherProjectMounts } from "./check/other-project-mounts.js";
import { UnmountedSources } from "./check/unmounted-sources.js";
import { Placeholder } from "./compiled-layout.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { CompiledScopeReader } from "./compiled-scope-reader.js";

export interface PreparedConfig {
	readonly config: ResolvedConfig;
	readonly projectFile: RojoProjectFile;
	readonly findings: WriteFindings;
	readonly summary: WriteSummary;
	readonly readFiles: readonly string[];
	readonly placeholders: readonly Placeholder[];
}

export type PipelineRun =
	| {
			readonly stoppedAt: "placement";
			readonly errors: readonly Diagnostic[];
	  }
	| {
			readonly stoppedAt: "assembly" | "validation";
			readonly placement: Placement;
			readonly errors: readonly Diagnostic[];
			readonly warnings: readonly Diagnostic[];
	  }
	| {
			readonly stoppedAt: "end";
			readonly placement: Placement;
			readonly prepared: PreparedConfig;
	  };

export function diagnosticsOf(run: PipelineRun): readonly Diagnostic[] {
	switch (run.stoppedAt) {
		case "placement":
			return run.errors;
		case "end":
			return run.prepared.findings.warnings;
		default:
			return [...run.errors, ...run.warnings];
	}
}

export class WritePipeline {
	private readonly metaReader: MetaReader;
	private readonly projectNames: NestedProjects;
	private readonly compiledPathCheck: CompiledPathCheck;
	private readonly mountClashes: MountClashes;
	private readonly otherProjectMounts: OtherProjectMounts;
	private readonly scopeReader: CompiledScopeReader;
	private readonly scopes = new Map<ResolvedConfig, Promise<CompilerScope>>();

	constructor(
		private readonly index: IndexReader,
		private readonly tools: readonly SyncTool[],
		@InstantiationService instantiationService: InstantiationService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {
		this.scopeReader = instantiationService.createInstance(
			CompiledScopeReader,
			index,
			tools
		);
		this.metaReader = instantiationService.createInstance(MetaReader);
		this.projectNames = instantiationService.createInstance(
			NestedProjects,
			index
		);
		this.compiledPathCheck =
			instantiationService.createInstance(CompiledPathCheck);
		this.mountClashes = instantiationService.createInstance(MountClashes);
		this.otherProjectMounts =
			instantiationService.createInstance(OtherProjectMounts);
	}

	async place(
		config: ResolvedConfig
	): Promise<Result<Placement, Diagnostic[]>> {
		return new Placer(
			this.index,
			config,
			this.tools,
			await this.projectNames.of(config),
			await this.scopeOf(config)
		).place();
	}

	private scopeOf(config: ResolvedConfig): Promise<CompilerScope> {
		let scope = this.scopes.get(config);
		if (!scope) {
			scope = this.scopeReader.of(config);
			this.scopes.set(config, scope);
		}
		return scope;
	}

	async compiledPathWarnings(config: ResolvedConfig): Promise<SyncWarnings> {
		const placement = await this.place(config);
		return placement.isOk()
			? SyncWarnings.known(
					await this.compiledPathCheck.check(placement.value)
				)
			: SyncWarnings.unknown;
	}

	async run(
		config: ResolvedConfig,
		sync: SyncWarnings = SyncWarnings.unknown
	): Promise<PipelineRun> {
		const placement = await this.place(config);
		if (placement.isErr())
			return { stoppedAt: "placement", errors: placement.error };
		const { errors } = placement.value;
		const assembled = await this.assemble(placement.value);
		if (assembled.isErr())
			return {
				stoppedAt: "assembly",
				placement: placement.value,
				errors: [...errors, ...assembled.error],
				warnings: [],
			};
		const missing = WritePipeline.missingOf(config, placement.value);
		if (missing.stopsWrite)
			return {
				stoppedAt: "validation",
				placement: placement.value,
				errors: [
					...errors,
					...missing.errors(await this.filesAmong(placement.value)),
				],
				warnings: [],
			};
		const { meta, assembly } = assembled.value;
		const raised = [
			...config.warnings,
			...meta.warnings,
			...new WriteValidator(
				assembly,
				this.environmentService.cwd,
				await this.projectNames.dataModelsOf(config)
			).validate(),
			...(await this.mountClashes.diagnostics(placement.value)),
			...new UnmountedSources(
				config,
				this.index,
				await this.otherProjectMounts.of(config)
			).diagnostics(),
		];
		const warnings = raised.filter((diagnostic) => !isError(diagnostic));
		const stopping = [...errors, ...raised.filter(isError)];
		if (stopping.length > 0)
			return {
				stoppedAt: "validation",
				placement: placement.value,
				errors: stopping,
				warnings,
			};
		const { projectFile } = assembly;
		return {
			stoppedAt: "end",
			placement: placement.value,
			prepared: {
				config,
				projectFile,
				summary: placement.value.summary(),
				findings: {
					warnings,
					sync:
						sync.kind === "unknown"
							? SyncWarnings.known(
									await this.compiledPathCheck.check(
										placement.value
									)
								)
							: sync,
				},
				readFiles: [
					...meta.files,
					...(await this.scopeOf(config)).files,
				],
				placeholders: placement.value.layout.placeholdersOf(
					projectFile,
					(source) => placement.value.isFolder(source)
				),
			},
		};
	}

	private async filesAmong(placement: Placement): Promise<Set<string>> {
		const files = new Set<string>();
		for (const { sourcePath, exists } of placement.roots)
			if (!exists && (await this.fileSystemService.isFile(sourcePath)))
				files.add(sourcePath);
		return files;
	}

	private static missingOf(
		config: ResolvedConfig,
		placement: Placement
	): MissingSourcePaths {
		return new MissingSourcePaths(
			placement.roots,
			config.projectFile,
			config.usesDefaultSourcePath
		);
	}

	private async assemble(placement: Placement) {
		const meta = await this.metaReader.read(placement);
		if (meta.isErr()) return err(meta.error);
		const assembly = new TreeAssembler(placement, meta.value).assemble();
		return assembly.isErr()
			? err(assembly.error)
			: ok({ meta: meta.value, assembly: assembly.value });
	}
}
