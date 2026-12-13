import path from "path";
import { JsoncComments } from "../../base/jsonc-comments.js";
import { DOCS_URL } from "../../platform/product/product-service.js";
import { UsageError } from "../../base/errors.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { parse } from "../../base/jsonc.js";
import { getOwn, isObject } from "../../base/objects.js";
import {
	commandWith,
	joinedBriefly,
	joinedWithAnd,
} from "../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	DEFAULT_PROJECT_FILE,
	projectStem,
	RogenConfig,
	configFileContent,
	configFileName,
} from "../config/config.js";
import { RojoFile } from "../rojo/rojo.js";
import { projectFileName } from "../rojo/rojo-project.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { CarriedProject } from "./carried-project.js";
import { CarriedProjectReader } from "./carried-project-reader.js";
import { InitDirectory } from "./init-directory.js";
import { InitPlanBuilder } from "./init-plan-builder.js";
import { OutputConfigs, RELEASE_OUTPUT } from "./output-configs.js";
import { InitQuestions } from "./init-questions.js";
import { InitKind } from "./init-service.js";
import { NewStarterReader } from "./new-starter-reader.js";
import { LISTED_SHOWN, SetupProject } from "./project-code.js";
import { StarterProject } from "./starter-project.js";
import { ProjectReader } from "./project-reader.js";
import { GITIGNORE } from "./project-template.js";
import { Setup } from "./setup.js";
import { StartingRoutes } from "./starting-routes.js";
import { ProjectTree, TreeChoice, TreePlan } from "./tree-plan.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

interface ConfiguredProject {
	readonly project: SetupProject;
	readonly tree: TreePlan;
	readonly routes: Record<string, string> | undefined;
	readonly kept: readonly string[];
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

const defined = <T>(value: T | undefined): value is T => value !== undefined;

const GITKEEP = ".gitkeep";

const isServerScript = (name: string): boolean => {
	const file = new RojoFile(name, SyncRules.DEFAULT);
	return file.isLuau && file.scriptSuffix === "server";
};

export class ProjectSetup implements Setup<readonly SetupProject[]> {
	private readonly reader: ProjectReader;
	private readonly carried: CarriedProjectReader;
	private readonly starter: NewStarterReader;
	private unliftedPlaces: readonly string[] = [];

	constructor(
		private readonly directory: InitDirectory,
		private readonly questions: InitQuestions,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.reader = instantiationService.createInstance(
			ProjectReader,
			directory.path
		);
		this.carried = instantiationService.createInstance(
			CarriedProjectReader,
			directory,
			questions
		);
		this.starter = instantiationService.createInstance(
			NewStarterReader,
			directory,
			questions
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
		if (directory.hasHandWrittenProject || (kind && kind !== "place"))
			return [];
		const places = await this.placesAmong(
			directory
				.otherProjectFiles()
				.filter((file) => file === projectFileName(projectStem(file)))
		);
		if (directory.workspace.darkluaConfig === undefined) return places;
		this.unliftedPlaces = places.map(({ from }) => from);
		return [];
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
			const carried = await this.carried.read(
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
			? this.starter.read(language.value)
			: this.carried.read(tree.value, kind, language.value);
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

	private inferredTree():
		| {
				readonly layout: "rojoTemplate" | "services";
				readonly project: StarterProject;
		  }
		| undefined {
		const { templateFolders, serviceFolders } = this.directory.layout;
		if (templateFolders.length > 0)
			return {
				layout: "rojoTemplate",
				project: StarterProject.ofRojoTemplate(templateFolders),
			};
		if (serviceFolders.length > 0)
			return {
				layout: "services",
				project: StarterProject.ofServiceFolders(serviceFolders),
			};
		return undefined;
	}

	private async resolveTree(
		chosen: ReadChoice,
		kind: InitKind
	): Promise<Result<ProjectTree, UsageError>> {
		const { reader } = this;
		const inferred = this.inferredTree();
		if (chosen.kind === "new" && kind === "place" && inferred)
			return ok({
				kind: "inferred",
				layout: inferred.layout,
				project: await reader.withInitFolders(inferred.project),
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
		const kept = [...(derived?.routes.keys() ?? [])].filter(
			(key) => routes?.[key] !== undefined && !StartingRoutes.isKey(key)
		);
		return { project, tree, routes, kept };
	}

	private planProject(
		{ project, tree, routes, kept }: ConfiguredProject,
		builder: InitPlanBuilder,
		{ configs, lifted, named }: PlannedTogether
	): void {
		const { code } = project;
		const { language, sourcePaths, compiledPath } = code;
		this.summarise(builder, project, routes, kept, named);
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
		const uninstalled = this.uninstalledPackages(project);
		const others = this.directory.otherProjectFiles(
			DEFAULT_PROJECT_FILE,
			...lifted
		);
		const { compiler } = language;
		const { trackedFolders } = this.directory;
		const writesIgnore = project.writes.files.some(
			({ fileName, addition }) =>
				fileName === GITIGNORE && addition === undefined
		);
		for (const file of project.writes.files) builder.addFile(file);
		if (!project.writes.skipGit) builder.requestGitInit();
		project.plan(builder, {
			notes: [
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
				othersNote: this.othersNote(
					others,
					project.configFile,
					sourcePaths
				),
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
			trackedProjectFiles:
				project.tree.kind === "lift"
					? (lifted.length > 0 ? lifted : [project.tree.from]).filter(
							(file) => this.directory.tracks(file)
						)
					: [],
		});
	}

	private othersNote(
		others: readonly string[],
		configFile: string,
		sourcePaths: readonly string[]
	): string {
		const left = `Left alone: ${others.join(", ")}. Rojo runs a plain project file as it is`;
		const places = this.unliftedPlaces;
		if (places.length === 0) return `${left}.`;
		return `${left}, and init lifts no place beside ${this.directory.workspace.darkluaConfig}. ${configFile} is a new place that routes all of ${joinedWithAnd(sourcePaths)}, so it holds the code of ${joinedWithAnd(places)} together and is none of them. Serve one place with '${commandWith("rogen serve", projectStem(places[0]))}', and move a place to Rogen as ${DOCS_URL}/multi-place#move-rojo-places says.`;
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
		kept: readonly string[],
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
					...(kept.length > 0 && { kept }),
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
