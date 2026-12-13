import path from "path";
import { JsoncComments } from "../../base/jsonc-comments.js";
import { UsageError } from "../../base/errors.js";
import { containsPosix, normalizeDir } from "../../base/path.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { parse } from "../../base/jsonc.js";
import { getOwn, isObject } from "../../base/objects.js";
import { joinedBriefly, joinedWithAnd } from "../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	DEFAULT_PROJECT_FILE,
	projectStem,
	DEFAULT_SOURCE_PATH,
	RogenConfig,
	configFileContent,
	configFileName,
} from "../config/config.js";
import { RojoFile } from "../rojo/rojo.js";
import { projectFileName } from "../rojo/rojo-project.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { Language, Mount, PlannedFile } from "../toolchain/toolchain.js";
import { CarriedProject, CarriedTree, LiftedPlace } from "./carried-project.js";
import { GreeterSample } from "./greeter-sample.js";
import { SampleGame } from "./sample-game.js";
import { InitDirectory } from "./init-directory.js";
import { InitPlanBuilder } from "./init-plan-builder.js";
import { OutputConfigs, RELEASE_OUTPUT } from "./output-configs.js";
import { InitQuestions } from "./init-questions.js";
import { InitKind } from "./init-service.js";
import { NewStarter } from "./new-starter.js";
import { LISTED_SHOWN, ProjectCode, SetupProject } from "./project-code.js";
import { ProjectFiles } from "./project-files.js";
import { IgnoredFiles, ProjectTemplate } from "./project-template.js";
import { StarterProject } from "./starter-project.js";
import { ProjectReader } from "./project-reader.js";
import { Setup } from "./setup.js";
import { RobloxTsStarter } from "./roblox-ts-starter.js";
import { STANDARD_ROUTE_IDS, StartingRoutes } from "./starting-routes.js";
import { StarterPlaces, StartingPlaces } from "./starter-places.js";
import { ProcessedFolder } from "./processed-folder.js";
import { DerivedRoutes } from "./derived-routes.js";
import { MountedCode } from "./mounted-code.js";
import { CodeFinder } from "./code-finder.js";
import { UnmountedFiles } from "./unmounted-files.js";
import { ProjectTree, TreeChoice, TreePlan } from "./tree-plan.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

interface ConfiguredProject {
	readonly project: SetupProject;
	readonly starting: StartingRoutes | undefined;
	readonly tree: TreePlan;
	readonly routes: Record<string, string> | undefined;
}

interface PlaceFile {
	readonly from: string;
	readonly project: StarterProject;
}

interface PlannedTogether {
	readonly configs: readonly string[];
	readonly lifted: readonly string[];
	readonly named: boolean;
}

type ReadChoice =
	| { readonly kind: "new" }
	| {
			readonly kind: "lift";
			readonly from: string;
			readonly project: StarterProject;
	  };

function mountsOf(directory: InitDirectory, language: Language): Mount[] {
	return [
		...language.mounts(),
		...directory.workspace.packageMounts(language),
	];
}

function ignoredFilesOf(
	directory: InitDirectory,
	language: Language,
	handWritten: readonly string[]
): IgnoredFiles {
	const { workspace } = directory;
	const robloxTs = RobloxTsStarter.of(language) !== undefined;
	return {
		compiled: robloxTs
			? RobloxTsStarter.ignored(language.compiler?.outDir)
			: [],
		installed: [
			...(robloxTs || workspace.nodeModules ? ["node_modules"] : []),
			...(workspace.packageManager?.installedDirs ?? []),
		]
			.filter((dir) => !directory.trackedFolders.includes(dir))
			.map((dir) => `/${dir}`),
		handWritten,
	};
}

const defined = <T>(value: T | undefined): value is T => value !== undefined;

const GITKEEP = ".gitkeep";

const isServerScript = (name: string): boolean => {
	const file = new RojoFile(name, SyncRules.DEFAULT);
	return file.isLuau && file.scriptSuffix === "server";
};

const LIFTED_HERE = `${DEFAULT_PROJECT_FILE} is here, which init lifts.`;

export class ProjectSetup implements Setup<readonly SetupProject[]> {
	private readonly files: ProjectFiles;
	private readonly reader: ProjectReader;

	constructor(
		private readonly directory: InitDirectory,
		private readonly questions: InitQuestions,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.files = instantiationService.createInstance(
			ProjectFiles,
			directory.path
		);
		this.reader = instantiationService.createInstance(
			ProjectReader,
			directory.path
		);
	}

	async ask(): Promise<
		Result<readonly SetupProject[] | undefined, Diagnostic[] | UsageError>
	> {
		const places = await this.placeFiles();
		if (places.length > 0) return this.liftPlaces(places);
		const one = await this.askOne();
		return one.isOk() && one.value
			? ok([one.value])
			: one.map(() => undefined);
	}

	private async placeFiles(): Promise<PlaceFile[]> {
		const { directory, questions } = this;
		const { kind } = questions.choices;
		if (
			directory.hasHandWrittenProject ||
			directory.workspace.darkluaConfig !== undefined ||
			(kind && kind !== "place")
		)
			return [];
		return this.placesAmong(
			directory
				.otherProjectFiles()
				.filter((file) => file === projectFileName(projectStem(file)))
		);
	}

	private async liftPlaces(
		places: readonly PlaceFile[]
	): Promise<
		Result<CarriedProject[] | undefined, Diagnostic[] | UsageError>
	> {
		const { directory, questions } = this;
		const kind = questions.kind(directory, "place");
		const language = await questions.language(directory);
		if (language.isErr()) return language;
		if (language.value === undefined) return ok(undefined);
		const files = places.map(({ from }) => from);
		const projects: CarriedProject[] = [];
		for (const { from, project } of places) {
			const carried = await this.carried(
				{
					kind: "lift",
					from,
					project: await this.reader.withInitFolders(project),
				},
				kind,
				language.value,
				{ place: projectStem(from), lifted: files }
			);
			if (carried.isErr()) return carried;
			projects.push(carried.value);
		}
		return ok(projects);
	}

	private async askOne(): Promise<
		Result<SetupProject | undefined, Diagnostic[] | UsageError>
	> {
		const { directory, questions } = this;
		const chosen = await this.read(questions.tree(directory));
		if (chosen.isErr()) return chosen;
		const kind = questions.kind(
			directory,
			chosen.value.kind === "lift"
				? await this.kindOf(chosen.value.project)
				: undefined
		);
		const tree = await this.resolveTree(chosen.value, kind);
		if (tree.isErr()) return tree;
		const language = await questions.language(directory);
		if (language.isErr()) return language;
		if (language.value === undefined) return ok(undefined);
		return tree.value.kind === "new"
			? this.newStarter(language.value)
			: this.carried(tree.value, kind, language.value);
	}

	private async carried(
		tree: CarriedTree,
		kind: InitKind,
		language: Language,
		among?: LiftedPlace
	): Promise<Result<CarriedProject, UsageError>> {
		const { directory, questions } = this;
		const first =
			!among || (tree.kind === "lift" && among.lifted[0] === tree.from);
		const liftedFiles =
			among?.lifted ?? (tree.kind === "lift" ? [tree.from] : []);
		if (questions.choices.places === true)
			return err(
				new UsageError(
					`--places ${
						among
							? `starts a new tree, and init lifts ${joinedWithAnd(among.lifted)} here. Move ${among.lifted.length === 1 ? "it" : "them"} away first, or leave --places out.`
							: this.noPlacesBecause(kind, language, false)
					}`
				)
			);
		if (questions.choices.sample === true)
			return err(
				new UsageError(
					kind === "place"
						? "--sample adds the sample to a new project, and init keeps the tree this folder has. Leave --sample out."
						: `--sample is for a place, not for a ${kind}.`
				)
			);
		const compiledPath = language.compiler?.outDir;
		const lifted =
			tree.kind !== "template" && tree.project.takesRoutes
				? tree.project
				: undefined;
		const liftedMounts = lifted?.mountedFolders() ?? [];
		const alsoMounted = lifted
			? await this.reader.mountedBy(
					directory.otherProjectFiles(
						DEFAULT_PROJECT_FILE,
						...(tree.kind === "lift" ? [tree.from] : [])
					)
				)
			: [];
		const processorConfig = among
			? undefined
			: directory.workspace.darkluaConfig;
		const code =
			lifted && !language.compiler
				? await this.instantiationService
						.createInstance(MountedCode, directory.path)
						.find(
							lifted,
							[...directory.workspace.packageDirs],
							directory.layout.codeFolders,
							processorConfig !== undefined
						)
				: undefined;
		const sourcePaths = !lifted
			? []
			: code && (code.sourcePaths.length > 0 || code.keptOnly)
				? [...code.sourcePaths]
				: [directory.defaultSourcePath(language)];
		const processedFolder = code
			? code.processed
			: lifted && processorConfig !== undefined
				? await this.instantiationService
						.createInstance(ProcessedFolder, directory.path)
						.find(
							sourcePaths,
							liftedMounts,
							[compiledPath].filter(defined)
						)
				: undefined;
		const unmounted =
			lifted && tree.kind === "lift"
				? await this.instantiationService
						.createInstance(UnmountedFiles, directory.path)
						.find(
							sourcePaths,
							liftedMounts,
							lifted.toConfig().globIgnorePaths ?? [],
							[compiledPath, processedFolder].filter(defined)
						)
				: [];
		const ignoredPaths = [
			...(lifted?.toConfig().globIgnorePaths ?? []),
			...unmounted,
		];
		const keptCode =
			code && !code.processed
				? code.folders.filter(
						(folder) =>
							!sourcePaths.some((sourcePath) =>
								containsPosix(sourcePath, folder)
							)
					)
				: [];
		const outside =
			lifted && first
				? await this.codeOutside(
						[
							...sourcePaths,
							...liftedMounts,
							...(await this.reader.mountedBy(liftedMounts)),
							...alsoMounted,
						],
						language,
						[compiledPath, processedFolder]
					)
				: [];
		const skipGit = questions.skipGit();
		const template = await this.templateOf(
			kind,
			language,
			[DEFAULT_PROJECT_FILE, ...liftedFiles],
			compiledPath
		);
		const readme = tree.kind === "lift" ? undefined : template.readme;
		const script =
			tree.kind === "template" && directory.moduleRoot === undefined
				? template.script
				: undefined;
		const files = first
			? await this.absent([
					...(readme ? [readme] : []),
					...(skipGit ? [] : [template.gitignore]),
					...(script ? [script] : []),
				])
			: [];
		const routeKeys = STANDARD_ROUTE_IDS.map((id) => language.routeKey(id));
		const finder = this.instantiationService.createInstance(CodeFinder);
		const capturedKeys =
			tree.kind === "lift"
				? [
						...(
							await finder.keySpellings(
								directory.path,
								sourcePaths,
								routeKeys,
								liftedMounts
							)
						).keys(),
						...(await finder.scriptSuffixKeys(
							directory.path,
							sourcePaths,
							[
								...((lifted &&
									DerivedRoutes.of(
										lifted,
										sourcePaths
									)?.routes.keys()) ??
									[]),
							],
							liftedMounts,
							ignoredPaths
						)),
					]
				: [];
		return ok(
			new CarriedProject(
				kind,
				tree,
				await this.codeOf(
					language,
					sourcePaths,
					compiledPath,
					lifted ? mountsOf(directory, language) : [],
					outside
				),
				{
					files,
					emptyFolders: await this.emptyFolders(sourcePaths, files),
					skipGit,
					projectFilesHint: await this.files.projectFilesHint(
						template.ignored.handWritten
					),
				},
				{
					capturedKeys,
					...(processedFolder && {
						processed: {
							folder: processedFolder,
							config: processorConfig!,
						},
					}),
					keptCode,
					unmounted,
					bare: await this.bareFolders(finder, liftedMounts),
					...(tree.kind === "lift" && {
						comments: await this.reader.commentsIn(tree.from),
					}),
				},
				among
			)
		);
	}

	private async bareFolders(
		finder: CodeFinder,
		mounted: readonly string[]
	): Promise<string[]> {
		const bare = await Promise.all(
			mounted.map((folder) =>
				finder.holdsNoInstances(path.join(this.directory.path, folder))
			)
		);
		return mounted.filter((_, at) => bare[at]);
	}

	private async newStarter(
		picked: Language
	): Promise<Result<NewStarter | undefined, UsageError>> {
		const { directory, questions } = this;
		const starter = this.starterFor(picked);
		const language = starter ? picked.scaffolded!() : picked;
		const several = await this.severalPlaces(language, starter);
		if (several.isErr()) return several;
		if (several.value === undefined) return ok(undefined);
		const places = several.value
			? await this.instantiationService
					.createInstance(StarterPlaces)
					.plan(directory.path, language, starter)
			: undefined;
		const compiledPath = places?.compiledPath ?? language.compiler?.outDir;
		const sourcePaths = places
			? [...places.sourcePaths]
			: [directory.defaultSourcePath(language)];
		const outside = await this.codeOutside(sourcePaths, language, [
			compiledPath,
		]);
		const sample = await this.wantsSample(language, starter !== undefined);
		if (sample === undefined) return ok(undefined);
		if (sample === false && questions.choices.sample === true)
			return err(
				new UsageError(
					"--sample adds the sample to a new project, and this folder already has code or a project. Leave --sample out."
				)
			);
		const skipGit = questions.skipGit();
		const template = await this.templateOf(
			"place",
			language,
			[],
			compiledPath
		);
		const files = await this.absent([
			...(skipGit ? [] : [template.gitignore]),
			...(sample ? this.sampleFiles(language, sourcePaths, places) : []),
			...(places?.files ?? []),
		]);
		return ok(
			new NewStarter(
				await this.codeOf(
					language,
					sourcePaths,
					compiledPath,
					mountsOf(directory, language),
					outside
				),
				{
					files,
					emptyFolders: await this.emptyFolders(sourcePaths, files),
					skipGit,
					projectFilesHint: await this.files.projectFilesHint(
						template.ignored.handWritten
					),
				},
				places,
				sample ? new SampleGame() : undefined,
				starter && {
					tool: starter.scaffold(places !== undefined),
					after: places ? [starter.scripts(places.place)] : [],
				}
			)
		);
	}

	private async placesAmong(files: readonly string[]): Promise<PlaceFile[]> {
		const found: PlaceFile[] = [];
		for (const from of files) {
			const text = await tryWithAsync(() =>
				this.fileSystemService.readFile(
					path.join(this.directory.path, from)
				)
			);
			const parsed = parse(text.unwrapOr(""));
			const tree =
				parsed.isOk() && isObject(parsed.value)
					? getOwn(parsed.value, "tree")
					: undefined;
			const project = StarterProject.parse(text.unwrapOr(""));
			if (
				isObject(tree) &&
				getOwn(tree, "$className") === "DataModel" &&
				project.isOk()
			)
				found.push({ from, project: project.value });
		}
		return found;
	}

	private async codeOf(
		language: Language,
		sourcePaths: readonly string[],
		compiledPath: string | undefined,
		mounts: readonly Mount[],
		outside: readonly string[]
	): Promise<ProjectCode> {
		const keySpellings = await this.instantiationService
			.createInstance(CodeFinder)
			.keySpellings(
				this.directory.path,
				sourcePaths,
				STANDARD_ROUTE_IDS.map((id) => language.routeKey(id))
			);
		return {
			language,
			sourcePaths,
			...(compiledPath && { compiledPath }),
			mounts,
			keySpellings,
			outside,
		};
	}

	private async templateOf(
		kind: InitKind,
		language: Language,
		generated: readonly string[],
		compiledPath: string | undefined
	): Promise<ProjectTemplate> {
		const { directory } = this;
		const handWritten = await this.files.handWritten(generated, [
			...directory.workspace.packageDirs,
			...(directory.workspace.packageManager?.installedDirs ?? []),
			...[compiledPath].filter(defined),
		]);
		return new ProjectTemplate(
			kind,
			path.basename(directory.path),
			ignoredFilesOf(directory, language, handWritten)
		);
	}

	private sampleFiles(
		language: Language,
		sourcePaths: readonly string[],
		places: StartingPlaces | undefined
	): PlannedFile[] {
		const sample = new GreeterSample(
			language,
			path.basename(this.directory.path)
		);
		const common = places?.commonSourcePath ?? sourcePaths[0];
		return [
			...sample.featureFiles(common),
			...(places ? sample.place(places.placeSourcePath) : []),
			sample.readme(
				common,
				NewStarter.serveCommand(places),
				places?.place
			),
		];
	}

	private async emptyFolders(
		folders: readonly string[],
		files: readonly PlannedFile[]
	): Promise<string[]> {
		const there = await Promise.all(
			folders.map((folder) =>
				this.fileSystemService.exists(
					path.join(this.directory.path, folder)
				)
			)
		);
		return folders.filter(
			(folder, at) =>
				!there[at] &&
				!files.some(({ fileName }) => containsPosix(folder, fileName))
		);
	}

	private noPlacesBecause(
		kind: InitKind,
		language: Language,
		scaffolded: boolean
	): string | undefined {
		if (kind !== "place") return `is for a place, not for a ${kind}.`;
		const later =
			"Start with one place, then add more by hand, as the places guide shows.";
		if (language.compiler && !scaffolded)
			return `starts a new ${language.copy.label} project with places, and this folder already has one. ${later}`;
		if (this.directory.hasHandWrittenProject)
			return `starts a new tree, and ${LIFTED_HERE} Move ${DEFAULT_PROJECT_FILE} away first, or leave --places out.`;
		if (this.directory.layout.templateFolders.length > 0)
			return `starts a new tree, and ${DEFAULT_SOURCE_PATH} is laid out as Rojo's place template, which init keeps. Leave --places out.`;
		if (this.directory.holdsCode)
			return `starts a new project with places, and this folder already has code. ${later}`;
		return undefined;
	}

	private async severalPlaces(
		language: Language,
		starter: RobloxTsStarter | undefined
	): Promise<Result<boolean | undefined, UsageError>> {
		const problem = this.noPlacesBecause(
			"place",
			language,
			starter !== undefined
		);
		if (problem === undefined)
			return ok(await this.questions.places(this.directory, language));
		if (this.questions.choices.places === true)
			return err(new UsageError(`--places ${problem}`));
		return ok(false);
	}

	private codeOutside(
		held: readonly string[],
		language: Language,
		skipped: readonly (string | undefined)[]
	): Promise<string[]> {
		return this.instantiationService
			.createInstance(CodeFinder)
			.codeOutside(
				this.directory.path,
				held.map(normalizeDir),
				[
					...this.directory.workspace.packageDirs,
					...language.reservedFolders,
					...skipped,
				]
					.filter(defined)
					.map(normalizeDir)
			);
	}

	private starterFor(language: Language): RobloxTsStarter | undefined {
		const { directory } = this;
		return !directory.hasHandWrittenProject &&
			!directory.has("package.json") &&
			!language.present &&
			!directory.holdsCode
			? RobloxTsStarter.of(language)
			: undefined;
	}

	private async wantsSample(
		language: Language,
		scaffolded: boolean
	): Promise<boolean | undefined> {
		const writable =
			(!language.compiler || scaffolded) && !this.directory.holdsCode;
		return writable && this.questions.sample();
	}

	private async absent(
		files: readonly PlannedFile[]
	): Promise<PlannedFile[]> {
		const there = await Promise.all(
			files.map(({ fileName }) =>
				this.fileSystemService.exists(
					path.join(this.directory.path, fileName)
				)
			)
		);
		return files.filter(
			(file, at) => file.addition !== undefined || !there[at]
		);
	}

	private async kindOf(project: StarterProject): Promise<InitKind> {
		if (project.takesRoutes) return "place";
		const root = project.rootPath;
		if (root === undefined) return "model";
		if (isServerScript(path.posix.basename(root))) return "plugin";
		const scripts = await Promise.all(
			[...RojoFile.INIT_FILES]
				.filter(isServerScript)
				.map((name) =>
					this.fileSystemService.exists(
						path.join(this.directory.path, root, name)
					)
				)
		);
		return scripts.some(Boolean) ? "plugin" : "model";
	}

	private async read(
		chosen: TreeChoice
	): Promise<Result<ReadChoice, Diagnostic[]>> {
		if (chosen.kind === "new") return ok(chosen);
		const project = await this.reader.read(chosen.from);
		return project.isErr()
			? err(project.error)
			: ok({ ...chosen, project: project.value });
	}

	private async resolveTree(
		chosen: ReadChoice,
		kind: InitKind
	): Promise<Result<ProjectTree, UsageError>> {
		const { reader } = this;
		const { templateFolders } = this.directory.layout;
		if (chosen.kind === "new" && kind === "place" && templateFolders.length)
			return ok({
				kind: "rojoTemplate",
				project: await reader.withInitFolders(
					StarterProject.ofRojoTemplate(templateFolders)
				),
			});
		if (chosen.kind === "new")
			return ok(
				kind === "place"
					? chosen
					: {
							kind: "template",
							template: kind,
							project: StarterProject.ofScript(
								this.directory.moduleRoot
							),
						}
			);
		if (kind !== "place" && chosen.project.takesRoutes)
			return err(
				new UsageError(
					`--kind ${kind} starts a new ${kind}, and ${DEFAULT_PROJECT_FILE} is here, which init lifts as a place. Move ${DEFAULT_PROJECT_FILE} away first, or leave --kind out.`
				)
			);
		return ok({
			...chosen,
			project: await reader.withInitFolders(chosen.project),
		});
	}

	plan(projects: readonly SetupProject[], builder: InitPlanBuilder): void {
		const configured = projects.map((project) =>
			this.planConfig(project, builder)
		);
		const configs = builder.configNames;
		const lifted = projects.flatMap(({ tree }) =>
			tree.kind === "lift" ? [tree.from] : []
		);
		const named = lifted.some((from) => from !== DEFAULT_PROJECT_FILE);
		for (const each of configured)
			this.planProject(each, builder, { configs, lifted, named });
	}

	private planConfig(
		project: SetupProject,
		builder: InitPlanBuilder
	): ConfiguredProject {
		const { code } = project;
		const { language, sourcePaths, compiledPath } = code;
		const dirs = [
			...sourcePaths,
			compiledPath,
			project.processedPath,
		].filter(defined);
		const derived = project.derivedRoutes?.(dirs);
		const starting = project.takesRoutes
			? new StartingRoutes(
					language,
					derived,
					code.keySpellings,
					new Set(project.capturedKeys ?? [])
				)
			: undefined;
		const routes = starting?.routes;
		const tree = TreePlan.of({
			bare: project.bare ?? [],
			tree: project.tree,
			mounts: code.mounts,
			dirs,
			derived,
			landings: Object.values(routes ?? {}),
			configFile: project.configFile,
		});
		const { unmounted = [], written, processedPath } = project;
		const { name: ownName, ...fields } = tree.fields;
		const config: RogenConfig = {
			name:
				typeof ownName === "string"
					? ownName
					: (project.name ?? path.basename(this.directory.path)),
			...fields,
			...(unmounted.length > 0 && {
				globIgnorePaths: [
					...(tree.fields.globIgnorePaths ?? []),
					...unmounted,
				],
			}),
			...(routes && { sourcePaths: [...sourcePaths], routes }),
			...(compiledPath && { compiledPath }),
		};
		builder.setConfig(config, written, project.configFile);
		const liftedComments = project.liftedComments ?? 0;
		const keptComments =
			liftedComments > 0
				? JsoncComments.of(configFileContent(config, written))!.count
				: 0;
		if (keptComments < liftedComments && project.tree.kind === "lift")
			builder.addWarning(
				warningDiagnostic(
					"init.commentsDropped",
					{ resource: project.tree.from },
					`${project.configFile} keeps ${keptComments} of the ${liftedComments} comments of ${project.tree.from}, and init writes ${project.projectFile} over it, so the others are lost${this.directory.tracks(project.tree.from) ? " from the folder, though git still has them" : `. 'rogen init --dry-run' shows this first`}.`
				)
			);
		for (const { stem, config: output } of OutputConfigs.of(config, {
			processedPath,
			releasePath: processedPath ?? compiledPath,
			releaseIgnore: this.directory.workspace.testRunner
				? `**/*.spec.${language.extension}`
				: undefined,
		})) {
			const name = `${project.outputPrefix}${stem}`;
			const file = configFileName(name);
			builder.setConfig(output, written, file, false);
			if (stem === RELEASE_OUTPUT)
				builder.addNote(
					`Wrote ${file}, which is ${project.configFile} that also leaves out **/*.spec.${language.extension}. Build it with 'rogen build ${name}'.`
				);
		}
		return { project, starting, tree, routes };
	}

	private planProject(
		{ project, starting, tree, routes }: ConfiguredProject,
		builder: InitPlanBuilder,
		{ configs, lifted, named }: PlannedTogether
	): void {
		const { code } = project;
		const { language, sourcePaths, compiledPath } = code;
		this.summarise(builder, project, routes, named);
		for (const sourcePath of sourcePaths)
			if (project.writes.emptyFolders.includes(sourcePath))
				builder.addFile({
					fileName: path.posix.join(sourcePath, GITKEEP),
					content: "",
				});
			else builder.addDirectory(sourcePath);
		for (const warning of tree.warnings) builder.addWarning(warning);
		if (code.outside.length > 0)
			builder.addWarning(
				ProjectSetup.outsideWarning(
					project.configFile,
					sourcePaths[0],
					code.outside
				)
			);
		const leftOut = starting?.leftOut ?? [];
		const uninstalled = this.uninstalledPackages(project);
		const others = this.directory.otherProjectFiles(
			DEFAULT_PROJECT_FILE,
			...lifted
		);
		const { compiler } = language;
		const { trackedFolders } = this.directory;
		const writesIgnore = project.writes.files.some(
			({ fileName }) => fileName === ".gitignore"
		);
		for (const file of project.writes.files) builder.addFile(file);
		if (!project.writes.skipGit) builder.requestGitInit();
		project.plan(builder, {
			notes: [
				...(leftOut.length > 0
					? [
							`Left out the ${leftOut.length === 1 ? "route" : "routes"} ${joinedWithAnd(leftOut)}, which would move folders and files of ${joinedWithAnd(sourcePaths)} named so. Rename them to route them.`,
						]
					: []),
				...tree.notes,
				...(writesIgnore && trackedFolders.length > 0
					? [
							`Left ${joinedWithAnd(trackedFolders.map((dir) => `/${dir}`))} out of .gitignore, since git tracks ${trackedFolders.length === 1 ? "it" : "them"}.`,
						]
					: []),
				...(uninstalled
					? [
							`Didn't mount ${uninstalled.sharedMount.path}, since it isn't installed. Once you run ${uninstalled.id} install, mount it at ${uninstalled.sharedMount.landing}.`,
						]
					: []),
			],
			...(others.length > 0 && {
				othersNote: `Left alone: ${others.join(", ")}. Rojo runs a plain project file as it is.`,
			}),
			...(compiler &&
				compiledPath && {
					compilerNote: `Syncing from ${compiledPath}, where ${compiler.name} compiles to.`,
				}),
			edits: tree.edits,
			configEdit:
				configs.length > 1
					? `Edit ${joinedWithAnd(configs)}, not their project files, which 'rogen write' replaces.`
					: `Edit ${configs[0]}, not ${project.projectFile}, which 'rogen write' replaces.`,
			folderName: path.basename(this.directory.path),
			tracksProjectFile:
				project.tree.kind === "lift" &&
				this.directory.tracks(project.tree.from),
		});
	}

	private uninstalledPackages(project: SetupProject) {
		const { packageManager, packageDirs } = this.directory.workspace;
		if (
			!packageManager ||
			packageDirs.has(packageManager.shared) ||
			!project.takesRoutes ||
			project.mountedFolders.includes(packageManager.shared)
		)
			return undefined;
		return packageManager;
	}

	private summarise(
		builder: InitPlanBuilder,
		project: SetupProject,
		routes: Record<string, string> | undefined,
		named: boolean
	): void {
		const { sourcePaths } = project.code;
		project.summarise(builder);
		if (routes)
			builder.addSummary({
				area: "Code",
				routes: {
					...(named && { config: project.configFile }),
					sourcePaths,
					routes,
				},
			});
	}

	private static outsideWarning(
		configFile: string,
		sourcePath: string | undefined,
		found: readonly string[]
	): Diagnostic {
		return warningDiagnostic(
			"init.codeOutsideSourcePaths",
			{ resource: configFile },
			`${joinedBriefly(found, LISTED_SHOWN)} ${found.length === 1 ? "holds" : "hold"} code outside the source paths and mounts, so it is not placed. ${sourcePath === undefined ? "Add its folder" : `Move it into ${sourcePath}, or add its folder`} to "sourcePaths".`
		);
	}
}
