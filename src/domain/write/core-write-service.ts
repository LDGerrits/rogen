import path from "path";
import { groupBy } from "../../base/collections.js";
import { UsageError } from "../../base/errors.js";
import { configStem } from "../config/config.js";
import { Result, err, ok } from "../../base/result.js";
import {
	isError,
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import {
	FileChange,
	FileChangeType,
} from "../../platform/file-system/file-changes.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import {
	IndexReader,
	IndexService,
} from "../../platform/file-system/index-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { ConfigSelection, ConfigService } from "../config/config-service.js";
import { RojoProject, rojoPathTarget } from "../rojo/rojo-project.js";
import { SyncTool } from "../toolchain/toolchain.js";
import { ToolchainService } from "../toolchain/toolchain-service.js";
import {
	WriteRun,
	WriteSet,
	CheckedConfig,
	FailedConfig,
	LoadedConfig,
	OutputFile,
	SyncWarnings,
	UnwrittenConfig,
	WrittenConfig,
	WrittenMount,
	isFailed,
} from "./write.js";
import {
	Asked,
	AskedLocations,
	RewriteOptions,
	WriteService,
	WriteDraft,
	Diagnosis,
	Landings,
	LocateQuery,
	LocatedDiagnosis,
	Locations,
} from "./write-service.js";
import { ConfigWarnings } from "./check/config-warnings.js";
import { UnwrittenMounts } from "./check/unwritten-mounts.js";
import {
	AskedPaths,
	outsideEveryConfig,
	skippedByEveryConfig,
	skippedMissing,
	skippedOutside,
	skippedUnplaced,
} from "./asked-paths.js";
import {
	PreparedConfig,
	WritePipeline,
	diagnosticsOf,
} from "./write-pipeline.js";
import { placeholderState } from "./compiled-layout.js";
import { ProjectFileStaleness } from "./check/project-file-staleness.js";
import { OutsideSourcePaths } from "./check/outside-source-paths.js";
import { LocateTargets } from "./locate/locate-targets.js";
import { Locator } from "./locate/locator.js";
import { OutputWriter } from "./output-writer.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { ServiceCollection } from "../../platform/instantiation/service-collection.js";
import {
	DraftFileReader,
	FileDraft,
} from "../../platform/file-system/draft-file-reader.js";

const ROGEN_ADVICE: ReadonlySet<string> = new Set(["scan.unmountedSource"]);

const RECHECK_WRITES_NOTHING: WrittenConfig["kind"] = "unchanged";

function withoutRogenAdvice(prepared: PreparedConfig): PreparedConfig {
	if (!prepared.config.isAdopted) return prepared;
	return {
		...prepared,
		findings: {
			...prepared.findings,
			warnings: prepared.findings.warnings.filter(
				({ code }) => !ROGEN_ADVICE.has(code)
			),
		},
	};
}

type Attempt = PreparedConfig | FailedConfig;

export class CoreWriteService implements WriteService {
	declare readonly _serviceBrand: undefined;

	private readonly writer: OutputWriter;
	private readonly syncTools: readonly SyncTool[];

	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@IndexService private readonly indexService: IndexService,
		@ToolchainService toolchainService: ToolchainService,
		@InstantiationService
		private readonly instantiationService: InstantiationService,
		@ConfigService private readonly configService: ConfigService
	) {
		this.syncTools = toolchainService.syncTools;
		this.writer = instantiationService.createInstance(OutputWriter);
	}

	write(
		selection: ConfigSelection,
		options: { readonly independent?: boolean } = {}
	): Promise<WriteRun> {
		return this.writeAll(selection, {
			write: true,
			independent: options.independent,
		});
	}

	check(selection: ConfigSelection): Promise<WriteRun> {
		return this.writeAll(selection, { write: false });
	}

	openDraft(draft: FileDraft): WriteDraft {
		const scope = this.instantiationService.createChild(
			new ServiceCollection([
				FileSystemService,
				this.instantiationService.createInstance(
					DraftFileReader,
					draft
				),
			]),
			{ rebuilt: [IndexService, ConfigService, WriteService] }
		);
		try {
			return scope.invokeFunction((accessor) => ({
				configService: accessor.get(ConfigService),
				writeService: accessor.get(WriteService),
				[Symbol.dispose]: () => scope[Symbol.dispose](),
			}));
		} catch (error) {
			scope[Symbol.dispose]();
			throw error;
		}
	}

	private async writeAll(
		selection: ConfigSelection,
		{
			write,
			independent = false,
			advice = false,
		}: {
			readonly write: boolean;
			readonly independent?: boolean;
			readonly advice?: boolean;
		}
	): Promise<WriteRun> {
		const { set, unloaded } = WriteSet.partition(selection);
		const listing = await this.indexService.list(set.indexedPaths);
		const attempts = await this.attempt(
			set.configs.map((config) => ({
				config,
				sync: SyncWarnings.unknown,
			})),
			listing,
			advice
		);
		const settled = await this.settle(
			attempts,
			unloaded.map(({ file }) => file),
			write,
			{ independent }
		);
		const outcomes = groupBy(
			[...unloaded, ...settled],
			(outcome) => outcome.file
		);
		return new WriteRun(
			selection.entries.flatMap((entry) => outcomes.get(entry.file)!)
		);
	}

	async rewrite(
		set: WriteSet,
		projectFile: string,
		listing: IndexReader,
		previous?: LoadedConfig,
		options: RewriteOptions = {}
	): Promise<LoadedConfig> {
		const config = set.configOf(projectFile);
		if (!config) throw new Error(`${projectFile} is not in the set.`);
		const previousSync =
			previous && CoreWriteService.sameVersion(previous, config)
				? previous.sync
				: SyncWarnings.unknown;
		const sync =
			previousSync.kind === "known"
				? previousSync
				: SyncWarnings.deferred;
		const attempts = await this.attempt([{ config, sync }], listing);
		const [outcome] = await this.settle(attempts, [], true, options);
		return sync.kind === "known"
			? outcome
			: this.checkCompiledPathAfterWrite(config, outcome, listing);
	}

	async recheck(
		set: WriteSet,
		projectFile: string,
		listing: IndexReader,
		previous: LoadedConfig,
		changes: readonly FileChange[]
	): Promise<LoadedConfig> {
		const config = set.configOf(projectFile);
		if (
			!CoreWriteService.sameVersion(previous, config) ||
			isFailed(previous) ||
			(await this.onlyPlaceholders(changes))
		)
			return previous;
		const sync = await this.compiledPathWarnings(config, listing);
		return sync.kind === "known"
			? CoreWriteService.withSyncWarnings(
					previous,
					sync,
					RECHECK_WRITES_NOTHING
				)
			: previous;
	}

	async locate(
		selection: ConfigSelection,
		targets?: LocateQuery
	): Promise<Result<Locations, DiagnosticsError>> {
		const { set } = WriteSet.partition(selection);
		const errors = uniqueDiagnostics(
			selection.entries.flatMap((entry) =>
				entry.status === "broken" ? entry.errors : []
			)
		);

		const listing = await this.indexService.list(set.indexedPaths);
		const located = await this.instantiationService
			.createInstance(Locator, listing, this.syncTools)
			.locate(set.configs, targets);
		if (located.isErr())
			return err(
				new DiagnosticsError([...errors, ...located.error.diagnostics])
			);
		const mounts =
			this.instantiationService.createInstance(UnwrittenMounts);
		const configs = await Promise.all(
			located.value.configs.map(async (one) => ({
				...one,
				configWarnings: await mounts.diagnostics(one.config),
			}))
		);
		return ok({
			...located.value,
			configs,
			errors,
			skipped: skippedByEveryConfig(configs),
		});
	}

	async landings(
		selection: ConfigSelection,
		asked: readonly string[]
	): Promise<Result<Landings, DiagnosticsError>> {
		const { set } = WriteSet.partition(selection);
		const listing = await this.indexService.list(set.indexedPaths);
		return this.instantiationService
			.createInstance(Locator, listing, this.syncTools)
			.landings(set.configs, asked);
	}

	async diagnose(query: LocateQuery): Promise<Result<Diagnosis, Error>> {
		if (query.args.length === 0) {
			const selection = await this.configService.select(
				await this.configService.configsHere()
			);
			if (selection.isErr()) return selection;
			return ok(await this.diagnoseWhole(selection.value));
		}
		const asking = await this.ask(query);
		if (asking.isErr()) return asking;
		const parts: Diagnosis[] = [];
		for (const { selection, indexes, whole } of asking.value.groups) {
			const found = whole
				? ok(await this.diagnoseWhole(selection))
				: await this.diagnosePaths(selection, {
						args: asking.value.argsAt(indexes),
						cwd: query.cwd,
					});
			if (found.isErr()) return found;
			parts.push(found.value);
		}
		return ok(asking.value.mergeDiagnoses(parts));
	}

	async locateAsked(
		query: LocateQuery
	): Promise<Result<AskedLocations, Error>> {
		if (query.args.length === 0) {
			const selection = await this.configService.select(
				await this.configService.configsHere()
			);
			if (selection.isErr()) return selection;
			const located = await this.locate(selection.value, query);
			return located.map((locations) => ({
				locations,
				skipped: [],
			}));
		}
		const asking = await this.ask(query, true);
		if (asking.isErr()) return asking;
		const parts: Locations[] = [];
		for (const { selection, indexes, whole } of asking.value.groups) {
			const located = await this.locate(selection, {
				args: whole ? [] : asking.value.argsAt(indexes),
				cwd: query.cwd,
			});
			if (located.isErr()) return located;
			parts.push(located.value);
		}
		const nearer = asking.value.mergeLocations(parts);
		const beside = await this.placingBeside(
			asking.value,
			nearer,
			query.cwd
		);
		const locations =
			beside.length > 0
				? asking.value.mergeLocations([...parts, ...beside])
				: nearer;
		return ok({
			locations,
			skipped: locations.skipped,
		});
	}

	private async placingBeside(
		asking: AskedPaths,
		nearer: Locations,
		cwd: string
	): Promise<Locations[]> {
		if (nearer.errors.length > 0) return [];
		const placed = new Set(
			nearer.configs.flatMap(({ instances }) =>
				instances
					.filter(({ files }) => files.length > 0)
					.map(({ reference }) => reference.text)
			)
		);
		const args = asking.instanceArgs
			.filter(([instance]) => !placed.has(instance))
			.map(([, arg]) => arg);
		if (args.length === 0) return [];
		const found: Locations[] = [];
		for (const file of await asking.around()) {
			const selection = await this.configService.select([file]);
			const located = selection.isOk()
				? await this.locate(selection.value, { args, cwd })
				: selection;
			if (
				located.isOk() &&
				located.value.configs.some(({ instances }) =>
					instances.some(({ files }) => files.length > 0)
				)
			)
				found.push({ ...located.value, errors: [] });
		}
		return found;
	}

	private async ask(
		{ args: given, cwd }: LocateQuery,
		namedScopePaths = false
	): Promise<Result<AskedPaths, Error>> {
		const resolved = await this.configService.resolveNames(given);
		if (resolved.isErr()) return resolved;
		const args = resolved.value;
		const { asked } = await this.instantiationService
			.createInstance(LocateTargets)
			.classify({ args, cwd });
		const unknown = await this.unknownName(args, asked);
		if (unknown) return err(unknown);
		const covering = await this.configService.selectCovering(
			asked.map((one) => ("path" in one ? one.path : undefined)),
			namedScopePaths
		);
		if (covering.isErr()) return covering;
		return ok(new AskedPaths(args, asked, covering.value));
	}

	private async unknownName(
		args: readonly string[],
		asked: readonly Asked[]
	): Promise<UsageError | undefined> {
		for (const [index, one] of asked.entries())
			if (
				"path" in one &&
				/^[^/\\.]+$/.test(args[index]) &&
				!(await this.fileSystemService.exists(one.path))
			) {
				const names = (await this.configService.configsHere()).map(
					(file) => configStem(path.basename(file))!
				);
				return new UsageError(
					`"${args[index]}" is not a config here, and no file or folder has that name.`,
					names.length > 0
						? `Name one of ${names.join(", ")}, or a path.`
						: "Name a config or a path."
				);
			}
		return undefined;
	}

	private async diagnoseWhole(
		selection: ConfigSelection
	): Promise<Diagnosis> {
		const { diagnostics } = await this.writeAll(selection, {
			write: false,
			advice: true,
		});
		return {
			diagnostics,
			stoppedBy: [],
			failing: diagnostics,
			skipped: [],
		};
	}

	private async diagnosePaths(
		selection: ConfigSelection,
		targets: LocateQuery
	): Promise<Result<Diagnosis, DiagnosticsError>> {
		const { set } = WriteSet.partition(selection);
		const errors = uniqueDiagnostics(
			selection.entries.flatMap((entry) =>
				entry.status === "broken" ? entry.errors : []
			)
		);
		const listing = await this.indexService.list(set.indexedPaths);
		const checked = await this.instantiationService
			.createInstance(Locator, listing, this.syncTools)
			.check(set.configs, targets);
		if (checked.isErr())
			return err(
				new DiagnosticsError([...errors, ...checked.error.diagnostics])
			);
		const configs = checked.value.map(({ locations }) => locations);
		const outside = new OutsideSourcePaths(
			configs.flatMap(({ config }) => config.sourcePaths)
		);
		const misspelt = outsideEveryConfig(configs).map((source) => ({
			source,
			warnings: outside.about(source),
		}));
		const shown = checked.value.map(({ locations, findings, own }) => {
			const reaching = new LocatedDiagnosis(locations).reaching;
			return [
				...reaching,
				...findings.filter(
					(diagnostic) =>
						own.has(diagnostic) && !reaching.includes(diagnostic)
				),
			];
		});
		const diagnostics = uniqueDiagnostics([
			...errors,
			...misspelt.flatMap(({ warnings }) => warnings),
			...shown.flat(),
		]);
		const stoppedBy = uniqueDiagnostics(
			checked.value.flatMap(({ findings }, at) =>
				findings.filter(
					(diagnostic) =>
						isError(diagnostic) && !shown[at].includes(diagnostic)
				)
			)
		);
		return ok({
			diagnostics,
			stoppedBy,
			failing: uniqueDiagnostics([...diagnostics, ...stoppedBy]),
			skipped: skippedOutside(
				misspelt
					.filter(({ warnings }) => warnings.length === 0)
					.map(({ source }) => source),
				configs
			)
				.concat(skippedMissing(configs))
				.concat(skippedUnplaced(configs)),
		});
	}

	private async attempt(
		configs: readonly {
			readonly config: ResolvedConfig;
			readonly sync: SyncWarnings;
		}[],
		listing: IndexReader,
		advice = false
	): Promise<Attempt[]> {
		const pipeline = this.instantiationService.createInstance(
			WritePipeline,
			listing,
			this.syncTools
		);
		const attempts: Attempt[] = [];
		for (const { config, sync } of configs) {
			const run = await pipeline.run(config, sync);
			attempts.push(
				run.stoppedAt === "end"
					? advice
						? run.prepared
						: withoutRogenAdvice(run.prepared)
					: FailedConfig.before(config, diagnosticsOf(run), sync)
			);
		}
		return attempts;
	}

	private async settle(
		attempts: readonly Attempt[],
		unloaded: readonly string[],
		write: boolean,
		options: RewriteOptions & { readonly independent?: boolean }
	): Promise<LoadedConfig[]> {
		const prepared = attempts.filter(
			(attempt): attempt is PreparedConfig => !isFailed(attempt)
		);
		const failed = [
			...unloaded,
			...attempts.filter(isFailed).map(({ config }) => config.file),
		];
		if (write && (options.independent || failed.length === 0))
			return [
				...attempts.filter(isFailed),
				...(await this.withMountWarnings(
					await this.writeInOrder(prepared, {
						...options,
						stopOnFailure: !options.independent,
					})
				)),
			];
		return Promise.all(
			attempts.map(async (attempt) => {
				if (isFailed(attempt)) return attempt;
				if (write) return CoreWriteService.unwritten(attempt, failed);
				const checked = await this.withStaleness(attempt);
				return failed.length === 0
					? new CheckedConfig(
							checked.config,
							checked.findings,
							checked.summary,
							checked.readFiles,
							await this.instantiationService
								.createInstance(ProjectFileStaleness)
								.isMissing(checked.config)
						)
					: CoreWriteService.unwritten(checked, failed);
			})
		);
	}

	private withMountWarnings(
		outcomes: readonly LoadedConfig[]
	): Promise<LoadedConfig[]> {
		const mounts =
			this.instantiationService.createInstance(UnwrittenMounts);
		return Promise.all(
			outcomes.map(async (outcome) =>
				isFailed(outcome)
					? outcome
					: outcome.withWarnings(
							await mounts.diagnostics(outcome.config)
						)
			)
		);
	}

	private async withStaleness(
		attempt: PreparedConfig
	): Promise<PreparedConfig> {
		const added = await this.instantiationService
			.createInstance(ConfigWarnings)
			.diagnostics(attempt.config, async () => attempt.projectFile);
		if (added.length === 0) return attempt;
		return {
			...attempt,
			findings: {
				...attempt.findings,
				warnings: [...attempt.findings.warnings, ...added],
			},
		};
	}

	private async writeInOrder(
		prepared: readonly PreparedConfig[],
		{
			force,
			leavesCompiledPath,
			stopOnFailure,
		}: RewriteOptions & { readonly stopOnFailure: boolean }
	): Promise<LoadedConfig[]> {
		const outcomes: LoadedConfig[] = [];
		let failed: string | undefined;
		for (const attempt of prepared) {
			const { config, projectFile, findings, summary, readFiles } =
				attempt;
			if (failed) {
				outcomes.push(CoreWriteService.unwritten(attempt, [failed]));
				continue;
			}
			const written = config.isAdopted
				? ok(false)
				: await this.writer.write(
						new OutputFile(config.projectFile),
						projectFile,
						{
							force,
							placeholders: leavesCompiledPath
								? []
								: attempt.placeholders,
						}
					);
			if (written.isErr() && stopOnFailure) failed = config.file;
			outcomes.push(
				written.isErr()
					? new FailedConfig(
							config,
							written.error.diagnostics,
							findings
						)
					: new WrittenConfig(
							config,
							written.value ? "wrote" : "unchanged",
							findings,
							summary,
							readFiles,
							projectFile.globIgnorePaths,
							CoreWriteService.mountsOf(attempt)
						)
			);
		}
		return outcomes;
	}

	private compiledPathWarnings(
		config: ResolvedConfig,
		listing: IndexReader
	): Promise<SyncWarnings> {
		return this.instantiationService
			.createInstance(WritePipeline, listing, this.syncTools)
			.compiledPathWarnings(config);
	}

	private async checkCompiledPathAfterWrite(
		config: ResolvedConfig,
		outcome: LoadedConfig,
		listing: IndexReader
	): Promise<LoadedConfig> {
		if (isFailed(outcome))
			return new FailedConfig(config, outcome.errors, {
				warnings: outcome.warnings,
				sync: SyncWarnings.unknown,
			});
		return CoreWriteService.withSyncWarnings(
			outcome,
			await this.compiledPathWarnings(config, listing)
		);
	}

	private async onlyPlaceholders(
		changes: readonly FileChange[]
	): Promise<boolean> {
		for (const { type, path: file } of changes) {
			if (type !== FileChangeType.ADDED) return false;
			const state = await placeholderState(this.fileSystemService, file);
			if (state !== "folder" && state !== "placeholder") return false;
		}
		return true;
	}

	private static sameVersion(
		outcome: LoadedConfig,
		config: ResolvedConfig | undefined
	): config is ResolvedConfig {
		return outcome.config === config;
	}

	private static withSyncWarnings(
		outcome: Exclude<LoadedConfig, FailedConfig>,
		sync: SyncWarnings,
		kind?: WrittenConfig["kind"]
	): LoadedConfig {
		const { config, summary, readFiles } = outcome;
		const findings = { warnings: outcome.warnings, sync };
		switch (outcome.kind) {
			case "notWritten":
				return new UnwrittenConfig(
					config,
					findings,
					summary,
					readFiles,
					outcome.blockedBy
				);
			case "wouldWrite":
				return new CheckedConfig(config, findings, summary, readFiles);
			default:
				return new WrittenConfig(
					config,
					kind ?? outcome.kind,
					findings,
					summary,
					readFiles,
					outcome.ignores,
					outcome.mounts
				);
		}
	}

	private static mountsOf({
		config,
		projectFile,
		placeholders,
	}: PreparedConfig): WrittenMount[] {
		const placeheld = new Set(placeholders.map(({ path }) => path));
		return new RojoProject(projectFile).mountedPaths().map((mount) => {
			const target = path.resolve(
				config.projectDir,
				rojoPathTarget(mount.path)
			);
			return { path: target, placeheld: placeheld.has(target) };
		});
	}

	private static unwritten(
		{ config, findings, summary, readFiles }: PreparedConfig,
		blockedBy: readonly string[]
	): UnwrittenConfig {
		return new UnwrittenConfig(
			config,
			findings,
			summary,
			readFiles,
			blockedBy
		);
	}
}
