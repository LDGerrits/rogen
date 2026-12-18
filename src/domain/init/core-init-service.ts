import path from "path";
import { joinedWithAnd } from "../../base/strings.js";
import { ProjectFiles } from "./project-files.js";
import { Disposable, toDisposable } from "../../base/disposable.js";
import { ErrorUtils, UsageError } from "../../base/errors.js";
import {
	ancestors,
	contains,
	isInside,
	samePath,
	selfAndAncestors,
	toPosix,
} from "../../base/path.js";
import { parse } from "../../base/jsonc.js";
import { isObject } from "../../base/objects.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	DiagnosticSeverity,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import {
	RenameFix,
	isError,
	isRenameFix,
} from "../../platform/diagnostics/diagnostic.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { FileDraft } from "../../platform/file-system/draft-file-reader.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { PromptService } from "../../platform/prompt/prompt-service.js";
import { ConfigService, validFile } from "../config/config-service.js";
import { isConfigFileName } from "../config/config.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { isProjectFileName } from "../rojo/rojo-project.js";
import { ToolchainService } from "../toolchain/toolchain-service.js";
import { WriteService } from "../write/write-service.js";
import { isRouteRespelling, writesDataModel } from "../write/write.js";
import { CodeFinder } from "./code-finder.js";
import { InitDirectory } from "./init-directory.js";
import { InitPlanBuilder } from "./init-plan-builder.js";
import { InitQuestions } from "./init-questions.js";
import { AgentReader } from "./agent-reader.js";
import { InitWriter } from "./init-writer.js";
import { GitRepository } from "./git-repository.js";
import { AgentSetup } from "./agent-setup.js";
import { AgentRules } from "./agent/agent-rules.js";
import { AgentFile } from "./agent/agent-file.js";
import { AgentHooks } from "./agent/agent-hooks.js";
import {
	InitAction,
	InitChoices,
	InitOptions,
	InitPlan,
	InitService,
	InitWritten,
	booleanFlag,
} from "./init-service.js";
import { ReviewMode, ReviewPrompts } from "./review-prompts.js";
import { InitSummary, SUMMARY_WIDTH } from "./init-summary.js";
import { Setup } from "./setup.js";
import { ProjectSetup } from "./project-setup.js";
import { FIX_OR_MOVE } from "./project-reader.js";
import { ToolchainSetup } from "./toolchain-setup.js";
import { RojoRunner } from "../runner/rojo-runner.js";
import { LiftCheck } from "./lift-check.js";
import { ToolLocator } from "../toolchain/tool-locator.js";
import {
	MigratedProject,
	PlannedMove,
	ProjectMigration,
} from "./project-migration.js";
import { MigrationSetup } from "./migration-setup.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

const SHAPING_FLAGS: Record<
	Exclude<keyof InitChoices, "agentRules" | "agentHook" | "skipGit">,
	true
> = { kind: true, language: true, sample: true, places: true };

function shapingFlagsOf(choices: InitChoices): string[] {
	return Object.keys(SHAPING_FLAGS).flatMap((choice) => {
		const value = choices[choice as keyof typeof SHAPING_FLAGS];
		if (value === undefined) return [];
		return [
			typeof value === "string"
				? `--${choice} ${value}`
				: booleanFlag(`--${choice}`, value),
		];
	});
}

function respelled(from: string, to: string): string {
	const before = path.basename(from);
	const after = path.basename(to);
	const at = [...after].findIndex(
		(letter, index) => letter !== before[index]
	);
	const word = /[A-Za-z0-9]/;
	let start = at;
	let end = at;
	while (start > 0 && word.test(after[start - 1])) start--;
	while (end < after.length && word.test(after[end])) end++;
	return after.slice(start, end);
}

function routeRespellings(
	diagnostics: readonly Diagnostic[]
): RenameFix["rename"][] {
	return diagnostics
		.filter(isRouteRespelling)
		.flatMap(({ fixes }) => (fixes ?? []).filter(isRenameFix))
		.map(({ rename }) => rename)
		.filter(({ from, to }) => from.toLowerCase() === to.toLowerCase());
}

function draftOf(plan: InitPlan): FileDraft {
	const at = (relative: string) => path.join(plan.directory, relative);
	return {
		files: new Map(
			plan.files.map(({ fileName, content }) => [at(fileName), content])
		),
		directories: [plan.directory, ...plan.directories.map(at)],
		moves: plan.moves.map(({ from, to }) => ({
			from: at(from),
			to: at(to),
		})),
	};
}

interface FolderRead {
	readonly directory: InitDirectory;
	readonly migrated: MigratedProject | undefined;
	readonly agents: () => Promise<
		Result<{ file: AgentFile; hooks: AgentHooks }, Error>
	>;
	readonly toolchain: () => Promise<Setup<unknown>>;
	readonly needsGitInit: () => Promise<boolean>;
	readonly lift: LiftCheck;
}

function once<T>(make: () => Promise<T>): () => Promise<T> {
	let made: Promise<T> | undefined;
	return () => (made ??= make());
}

const QUESTIONS: Readonly<Record<InitAction, string>> = {
	create: "Create this project?",
	lift: "Set up Rogen in this project?",
	migrate: "Migrate this project?",
	agents: "Add these agent files?",
};

export class CoreInitService implements InitService {
	declare readonly _serviceBrand: undefined;

	private readonly agentReader: AgentReader;
	private readonly writer: InitWriter;
	private readonly git: GitRepository;
	private readonly migrations = new Set<ProjectMigration>();

	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@PromptService private readonly promptService: PromptService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService,
		@ToolchainService private readonly toolchainService: ToolchainService,
		@ToolLocator private readonly locator: ToolLocator,
		@ConfigService private readonly configService: ConfigService,
		@WriteService private readonly writeService: WriteService,
		@RojoRunner private readonly finder: RojoRunner,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.agentReader = instantiationService.createInstance(AgentReader);
		this.git = instantiationService.createInstance(GitRepository);
		this.writer = instantiationService.createInstance(InitWriter, this.git);
	}

	async plan(
		options: InitOptions = {}
	): Promise<Result<InitPlan | undefined, Error>> {
		const { ask = true, choices = {} } = options;
		const read = await this.read(options);
		if (read.isErr()) return read;
		if (!(ask && this.promptService.isInteractive))
			return this.planWithin(
				read.value,
				this.instantiationService.createInstance(
					InitQuestions,
					false,
					choices,
					undefined
				)
			);
		const prompts = this.instantiationService.createInstance(ReviewPrompts);
		let shown: { plan: InitPlan; customizable: boolean } | undefined;
		let mode: ReviewMode = "quick";
		for (;;) {
			prompts.begin(mode);
			const planned = await this.planWithin(
				read.value,
				this.instantiationService.createInstance(
					InitQuestions,
					true,
					choices,
					prompts
				)
			);
			if (planned.isErr()) return planned;
			if (planned.value) {
				if (prompts.asked === 0 && planned.value.moves.length === 0)
					return planned;
				shown = {
					plan: planned.value,
					customizable: prompts.customizable > 0,
				};
			} else if (shown) prompts.undo();
			else return planned;
			const verdict = await this.accepted(shown.plan, shown.customizable);
			if (verdict === "yes") return ok({ ...shown.plan, reviewed: true });
			if (verdict === "cancel") return ok(undefined);
			mode = "customize";
		}
	}

	private accepted(
		plan: InitPlan,
		customizable: boolean
	): Promise<"yes" | "customize" | "cancel" | undefined> {
		return this.promptService
			.select<"yes" | "customize" | "cancel">({
				message: QUESTIONS[plan.action],
				description: InitSummary.lines(
					plan,
					Math.min(
						SUMMARY_WIDTH,
						this.promptService.detailWidth ?? SUMMARY_WIDTH
					)
				).join("\n"),
				choices: [
					{ value: "yes", label: "Yes" },
					...(customizable
						? [
								{
									value: "customize" as const,
									label: "Customize",
								},
							]
						: []),
					{ value: "cancel", label: "Cancel" },
				],
				initialValue: "yes",
			})
			.then((answer) => answer ?? "cancel");
	}

	private async read({
		place,
	}: InitOptions): Promise<Result<FolderRead, Error>> {
		const { cwd } = this.environmentService;
		const folder = place === undefined ? cwd : path.resolve(cwd, place);
		const inside = await this.insideCompiledPath(folder);
		if (inside.isErr()) return inside;
		const directory = await this.prepare(folder, place !== undefined);
		if (directory.isErr()) return directory;
		const migrated = await this.migrationIn(directory.value.path);
		if (migrated.isErr()) return err(new DiagnosticsError(migrated.error));
		const stale = (
			await this.configService.staleConfigsIn(directory.value.path)
		).filter(
			({ resource }) =>
				!migrated.value?.from.some((file) =>
					samePath(path.join(directory.value.path, file), resource)
				)
		);
		if (stale.length > 0) return err(new DiagnosticsError([...stale]));
		return ok({
			directory: directory.value,
			migrated: migrated.value,
			agents: once(() => this.agentsIn(directory.value)),
			toolchain: once(() => this.toolchainSetupIn(directory.value)),
			needsGitInit: once(() => this.git.needsInit(directory.value.path)),
			lift: this.instantiationService.createInstance(LiftCheck),
		});
	}

	private planWithin(
		read: FolderRead,
		questions: InitQuestions
	): Promise<Result<InitPlan | undefined, Error>> {
		if (read.migrated)
			return this.planMigrationIn(read, questions, read.migrated);
		if (read.directory.hasConfigs)
			return this.planAgentsIn(read, questions);
		return this.planIn(read, questions);
	}

	private async migrationIn(
		folder: string
	): Promise<Result<MigratedProject | undefined, Diagnostic[]>> {
		for (const migration of this.migrations) {
			const found = await migration.find(folder, this.fileSystemService);
			if (found.isErr() || found.value) return found;
		}
		return ok(undefined);
	}

	private async planMigrationIn(
		read: FolderRead,
		questions: InitQuestions,
		migrated: MigratedProject
	): Promise<Result<InitPlan | undefined, Error>> {
		const { directory } = read;
		const [shaping] = shapingFlagsOf(questions.choices);
		if (shaping !== undefined)
			return err(
				new UsageError(
					`${shaping} shapes a new config, and init migrates ${migrated.label} here.`,
					"Leave the flag out; edit the configs init writes, then run 'rogen check'."
				)
			);
		const agents = await this.agentSetupIn(read, questions);
		if (agents.isErr()) return agents;
		return this.planWith(read, questions, [
			this.instantiationService.createInstance(
				MigrationSetup,
				directory,
				migrated
			),
			agents.value,
			await read.toolchain(),
		]);
	}

	private async planAgentsIn(
		read: FolderRead,
		questions: InitQuestions
	): Promise<Result<InitPlan | undefined, Error>> {
		const { directory } = read;
		const { choices } = questions;
		const { configFiles } = directory;
		if (choices.agentRules !== true && choices.agentHook !== true)
			return err(new DiagnosticsError(directory.checkFree(configFiles)));
		const [shaping] = shapingFlagsOf(choices);
		if (shaping !== undefined)
			return err(
				new UsageError(
					`${shaping} shapes a new config, and ${configFiles.join(", ")} is here already.`,
					"Beside a config, --agent-rules and --agent-hook add only the agent files. To change the config, edit it and run 'rogen check'."
				)
			);
		const agents = await this.agentSetupIn(read, questions);
		if (agents.isErr()) return agents;
		if (agents.value.hookUnfound && choices.agentRules !== true)
			return err(
				new DiagnosticsError([
					AgentSetup.noCodingAgent(
						directory.path,
						DiagnosticSeverity.Error
					),
				])
			);
		return this.planWith(read, questions, [agents.value], "agents");
	}

	private async agentsIn(
		directory: InitDirectory
	): Promise<Result<{ file: AgentFile; hooks: AgentHooks }, Error>> {
		const file = await this.agentReader.fileIn(directory);
		if (file.isErr()) return file;
		const hooks = await this.agentReader.hooksIn(directory);
		if (hooks.isErr()) return hooks;
		return ok({ file: file.value, hooks: hooks.value });
	}

	private async agentSetupIn(
		read: FolderRead,
		questions: InitQuestions
	): Promise<Result<AgentSetup, Error>> {
		const agents = await read.agents();
		if (agents.isErr()) return agents;
		return ok(
			new AgentSetup(
				agents.value.file,
				agents.value.hooks,
				questions,
				read.directory.path
			)
		);
	}

	private async *enclosingConfigs(
		folder: string
	): AsyncGenerator<{ file: string; config: ResolvedConfig }> {
		const seen = new Set<string>();
		const { cwd } = this.environmentService;
		for (const above of [...ancestors(folder), ...selfAndAncestors(cwd)]) {
			for (const file of await this.configService.configsIn(above)) {
				if (seen.has(file)) continue;
				seen.add(file);
				const config = validFile(
					await this.configService.read(file)
				)?.config;
				if (config) yield { file, config };
			}
		}
	}

	private async insideCompiledPath(
		folder: string
	): Promise<Result<void, Error>> {
		for await (const { file, config } of this.enclosingConfigs(folder))
			if (
				config.compiledPath !== undefined &&
				contains(config.compiledPath, folder)
			)
				return err(
					new UsageError(
						`${this.shown(folder)} is inside the compiled path of ${this.shown(file)}, where the compiler writes its output.`,
						"Run 'rogen init' in a folder outside the compiled path, such as beside it."
					)
				);
		return ok(undefined);
	}

	private async nestsDataModel(plan: InitPlan): Promise<Result<void, Error>> {
		const roots = plan.files.flatMap(({ fileName, content }) => {
			const project = isConfigFileName(fileName)
				? parse(content)
				: undefined;
			return project?.isOk() && isObject(project.value)
				? [project.value]
				: [];
		});
		if (!roots.some(writesDataModel)) return ok(undefined);
		for await (const { file, config } of this.enclosingConfigs(
			plan.directory
		))
			if (
				config.sourcePaths.some((sourcePath) =>
					contains(sourcePath, plan.directory)
				)
			)
				return err(
					new UsageError(
						`${this.shown(plan.directory)} is inside a source path of ${this.shown(file)}, so a project there would nest a DataModel inside that game.`,
						"Run 'rogen init' in a folder outside the source paths, such as beside them, or give it a --kind of model or plugin."
					)
				);
		return ok(undefined);
	}

	private shown(file: string): string {
		return toPosix(path.relative(this.environmentService.cwd, file)) || ".";
	}

	private async notAFolder(
		directory: string
	): Promise<{ path: string; dangling: boolean } | undefined> {
		if (
			!(await this.fileSystemService.exists(directory)) &&
			(await this.isDanglingLink(directory))
		)
			return { path: directory, dangling: true };
		for (const folder of selfAndAncestors(directory))
			if (await this.fileSystemService.exists(folder))
				return (await this.fileSystemService.isDirectory(folder))
					? undefined
					: { path: folder, dangling: false };
		return undefined;
	}

	private async isDanglingLink(directory: string): Promise<boolean> {
		const beside = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(path.dirname(directory))
		);
		return (
			beside.isOk() &&
			beside.value.some(([name]) => name === path.basename(directory))
		);
	}

	private async prepare(
		directory: string,
		mayBeNew: boolean
	): Promise<Result<InitDirectory, Error>> {
		const blocked = mayBeNew ? await this.notAFolder(directory) : undefined;
		if (blocked)
			return err(
				new UsageError(
					`"${path.relative(this.environmentService.cwd, blocked.path)}" ${blocked.dangling ? "is a link to nothing" : "is a file"}, and init needs a folder.`,
					"Name a folder, such as 'rogen init my-game'."
				)
			);
		const missing =
			mayBeNew && !(await this.fileSystemService.exists(directory));
		const listing = !missing
			? await tryWithAsync(() =>
					this.fileSystemService.readDirectory(directory)
				)
			: ok([]);
		if (listing.isErr()) {
			return err(
				ErrorUtils.wrap(`Failed to read ${directory}`, listing.error)
			);
		}
		const entries = new Set(listing.value.map(([entry]) => entry));
		const workspace = await this.toolchainService.detect(directory);
		return ok(
			new InitDirectory(
				directory,
				entries,
				workspace,
				await this.instantiationService
					.createInstance(CodeFinder)
					.layoutOf(directory, workspace),
				await this.trackedAmong(
					directory,
					entries,
					[...entries].filter(isProjectFileName)
				),
				undefined,
				await this.trackedAmong(directory, entries, [
					...(workspace.packageManager?.installedDirs ?? []),
					"node_modules",
				])
			)
		);
	}

	private async trackedAmong(
		directory: string,
		entries: ReadonlySet<string>,
		folders: readonly string[]
	): Promise<string[]> {
		const present = folders.filter((folder) => entries.has(folder));
		const tracked = await Promise.all(
			present.map((folder) => this.git.tracks(directory, folder))
		);
		return present.filter((_, at) => tracked[at]);
	}

	private async planIn(
		read: FolderRead,
		questions: InitQuestions
	): Promise<Result<InitPlan | undefined, Error>> {
		const places = await this.nestedPlacesIn(read.directory);
		if (places.length > 0)
			return err(
				new UsageError(
					`${joinedWithAnd(places)} ${places.length === 1 ? "is a place" : "are places"} of ${places.length === 1 ? "its" : "their"} own, and a config here would mount ${places.length === 1 ? "it" : "them"} inside this one.`,
					`Run 'rogen init <folder>' in ${places.length === 1 ? "it" : "each"}, such as 'rogen init ${places[0]}'. To mount ${places.length === 1 ? "it" : "them"} here anyway, write default.rogen.json yourself.`
				)
			);
		const agents = await this.agentSetupIn(read, questions);
		if (agents.isErr()) return agents;
		return this.planWith(read, questions, [
			this.instantiationService.createInstance(
				ProjectSetup,
				read.directory,
				questions
			),
			agents.value,
			await read.toolchain(),
		]);
	}

	private async nestedPlacesIn(directory: InitDirectory): Promise<string[]> {
		if (directory.otherProjectFiles().length > 0) return [];
		return this.instantiationService
			.createInstance(ProjectFiles, directory.path)
			.nestedPlaces([
				...directory.workspace.packageDirs,
				...(directory.workspace.packageManager?.installedDirs ?? []),
			]);
	}

	private async toolchainSetupIn(
		directory: InitDirectory
	): Promise<Setup<unknown>> {
		const manifests = await this.toolchainService.readManifests(
			directory.path
		);
		return new ToolchainSetup(
			once(async () =>
				ToolchainSetup.stateOf(
					directory.path,
					manifests,
					await this.existingFolder(directory.path),
					{
						finder: this.finder,
						locator: this.locator,
					}
				)
			)
		);
	}

	private async existingFolder(folder: string): Promise<string> {
		const folders = [...selfAndAncestors(folder)];
		for (const existing of folders)
			if (await this.fileSystemService.exists(existing)) return existing;
		return folders[folders.length - 1];
	}

	private async planWith(
		read: FolderRead,
		questions: InitQuestions,
		setups: readonly Setup<unknown>[],
		action?: InitAction
	): Promise<Result<InitPlan | undefined, Error>> {
		const answered: { setup: Setup<unknown>; choices: unknown }[] = [];
		for (const setup of setups) {
			const asked = await setup.ask();
			if (asked.isErr())
				return err(
					asked.error instanceof UsageError
						? asked.error
						: new DiagnosticsError(asked.error)
				);
			if (asked.value === undefined) return ok(undefined);
			answered.push({ setup, choices: asked.value });
		}

		const builder = new InitPlanBuilder(
			read.directory,
			questions.interactive,
			questions.decided,
			this.environmentService.cwd
		);
		if (action) builder.setAction(action);
		for (const { setup, choices } of answered) setup.plan(choices, builder);
		const plan = builder.build();
		if (plan.isErr()) return err(new DiagnosticsError(plan.error));
		const nested = await this.nestsDataModel(plan.value);
		if (nested.isErr()) return nested;
		const renamed = await this.withRouteSpellings(plan.value);
		const lifted = await this.withLiftChecked(renamed, read.lift);
		if (lifted.isErr()) return lifted;
		return ok(
			lifted.value.gitInit
				? { ...lifted.value, gitInit: await read.needsGitInit() }
				: lifted.value
		);
	}

	private async withLiftChecked(
		plan: InitPlan,
		check: LiftCheck
	): Promise<Result<InitPlan, Error>> {
		const files = plan.liftedFrom ?? [];
		if (files.length === 0) return ok(plan);
		const draft = this.writeService.openDraft(draftOf(plan));
		try {
			const notes: string[] = [];
			for (const file of files) {
				const verdict = await check.verdict(plan, file, draft);
				if (verdict.kind === "differs" || verdict.kind === "unreadable")
					return err(new DiagnosticsError([verdict.error]));
				if (verdict.kind === "unchecked") notes.push(verdict.note);
			}
			return ok(
				notes.length > 0
					? { ...plan, notes: [...plan.notes, ...notes] }
					: plan
			);
		} finally {
			draft[Symbol.dispose]();
		}
	}

	private async withRouteSpellings(plan: InitPlan): Promise<InitPlan> {
		const failure = await this.writeCheckOf(plan);
		if (failure.isErr() || !(failure.value instanceof DiagnosticsError))
			return plan;
		const relative = (file: string) =>
			toPosix(path.relative(plan.directory, file));
		const written = plan.files.map(({ fileName }) => fileName);
		const isWritten = (from: string) =>
			written.some(
				(file) => file === from || file.startsWith(`${from}/`)
			);
		const renames = new Map<string, PlannedMove>();
		for (const rename of routeRespellings(failure.value.diagnostics))
			if (!isWritten(relative(rename.from)))
				renames.set(rename.from, {
					from: relative(rename.from),
					to: relative(rename.to),
					reason: `to match the route "${respelled(rename.from, rename.to)}"`,
				});
		if (renames.size === 0) return plan;
		const depth = ({ from }: PlannedMove) => from.split("/").length;
		return {
			...plan,
			moves: [
				...[...renames.values()].sort((a, b) => depth(b) - depth(a)),
				...plan.moves,
			],
		};
	}

	private async writeCheckOf(
		plan: InitPlan
	): Promise<Result<Error | undefined, Error>> {
		if (plan.configs.length === 0) return ok(undefined);
		const draft = this.writeService.openDraft(draftOf(plan));
		try {
			const selection = await draft.configService.select(plan.configs);
			if (selection.isErr()) return err(selection.error);
			return ok(
				(await draft.writeService.check(selection.value)).failure()
			);
		} finally {
			draft[Symbol.dispose]();
		}
	}

	registerMigration(migration: ProjectMigration): Disposable {
		this.migrations.add(migration);
		return toDisposable(() => this.migrations.delete(migration));
	}

	refreshAgentRules(folder: string): Promise<string[]> {
		return this.instantiationService
			.createInstance(AgentRules, this.git)
			.refresh(folder);
	}

	async check(plan: InitPlan): Promise<Result<readonly Diagnostic[], Error>> {
		const checked = await this.writeCheckOf(plan);
		if (checked.isErr()) return checked;
		const failure = checked.value;
		if (!failure) return ok([]);
		const errors =
			failure instanceof DiagnosticsError
				? failure.diagnostics.filter(isError)
				: [];
		return errors.length > 0 &&
			errors.every((error) =>
				CoreInitService.isAboutUserCode(error, plan)
			)
			? ok(errors)
			: err(CoreInitService.blamingLifted(failure, plan));
	}

	private static blamingLifted(failure: Error, plan: InitPlan): Error {
		if (
			!(failure instanceof DiagnosticsError) ||
			plan.liftedFrom?.length !== 1
		)
			return failure;
		const [from] = plan.liftedFrom;
		return new DiagnosticsError(
			failure.diagnostics.map((diagnostic) =>
				diagnostic.code.startsWith("config.") &&
				plan.configs.includes(
					path.relative(plan.directory, diagnostic.resource)
				)
					? errorDiagnostic(
							"init.projectUnreadable",
							{ resource: path.join(plan.directory, from) },
							`this is not a valid project file, so it can't be lifted: ${diagnostic.message} ${FIX_OR_MOVE}`
						)
					: diagnostic
			),
			failure.kind
		);
	}

	private static isAboutUserCode(error: Diagnostic, plan: InitPlan): boolean {
		const made = [
			...plan.files.map(({ fileName }) => fileName),
			...plan.moves.map(({ to }) => to),
		].map((file) => path.join(plan.directory, file));
		return [
			error.resource,
			...(error.related ?? []).map(({ resource }) => resource),
		].every(
			(file) =>
				isInside(file, plan.directory) &&
				!made.some((one) => samePath(one, file) || isInside(one, file))
		);
	}

	write(
		plan: InitPlan,
		onWritten: (written: InitWritten) => void,
		dryRun = false
	): Promise<Result<void, Error>> {
		return this.writer.write(plan, onWritten, dryRun);
	}
}
