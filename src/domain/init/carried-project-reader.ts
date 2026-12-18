import path from "path";
import { UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import { joinedWithAnd } from "../../base/strings.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { DEFAULT_PROJECT_FILE, DEFAULT_SOURCE_PATH } from "../config/config.js";
import { Language } from "../toolchain/toolchain.js";
import { CarriedProject, CarriedTree, LiftedPlace } from "./carried-project.js";
import { CodeFinder } from "./code-finder.js";
import { DerivedRoutes } from "./derived-routes.js";
import { InitDirectory } from "./init-directory.js";
import { InitQuestions } from "./init-questions.js";
import { InitKind } from "./init-service.js";
import { MountedCode } from "./mounted-code.js";
import { noPlacesBecause } from "./new-starter-reader.js";
import { ProcessedFolder } from "./processed-folder.js";
import { ProjectCodeReader } from "./project-code-reader.js";
import { ProjectReader } from "./project-reader.js";
import { STANDARD_ROUTE_IDS } from "./starting-routes.js";
import { UnmountedFiles } from "./unmounted-files.js";

const defined = <T>(value: T | undefined): value is T => value !== undefined;

export class CarriedProjectReader {
	private readonly codeReader: ProjectCodeReader;
	private readonly reader: ProjectReader;

	constructor(
		private readonly directory: InitDirectory,
		private readonly questions: InitQuestions,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.codeReader = instantiationService.createInstance(
			ProjectCodeReader,
			directory
		);
		this.reader = instantiationService.createInstance(
			ProjectReader,
			directory.path
		);
	}

	async read(
		tree: CarriedTree,
		kind: InitKind,
		language: Language,
		among?: LiftedPlace
	): Promise<Result<CarriedProject, UsageError>> {
		const { directory, questions, codeReader } = this;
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
							: noPlacesBecause(directory, kind, language, false)
					}`
				)
			);
		if (
			questions.choices.places === false &&
			among &&
			among.lifted.length > 1
		)
			return err(
				new UsageError(
					`--no-places keeps one place, and init lifts ${joinedWithAnd(among.lifted)} here, each into a config of its own. Leave --no-places out.`
				)
			);
		if (
			tree.kind === "template" &&
			language.compiler &&
			!directory.holdsCode
		)
			return err(
				new UsageError(
					`--kind ${kind} starts a Luau ${kind}, and --language ${language.copy.label} starts places only. Leave --language out, or use --kind place.`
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
		const processorConfig = among
			? undefined
			: directory.workspace.darkluaConfig;
		const code =
			tree.kind === "inferred" && tree.layout === "services"
				? { sourcePaths: [DEFAULT_SOURCE_PATH], folders: [] }
				: lifted && !language.compiler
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
		const outside =
			tree.kind === "inferred"
				? await codeReader.outside(
						[
							...sourcePaths,
							...liftedMounts,
							...(await this.reader.mountedBy(
								directory.otherProjectFiles(
									DEFAULT_PROJECT_FILE
								)
							)),
						],
						language,
						[compiledPath, processedFolder]
					)
				: [];
		const skipGit = questions.skipGit();
		const template = await codeReader.template(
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
								liftedMounts,
								ignoredPaths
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
				await codeReader.code(
					language,
					sourcePaths,
					compiledPath,
					lifted ? codeReader.mounts(language) : [],
					outside
				),
				await codeReader.writes(
					first
						? [
								...(readme ? [readme] : []),
								...(skipGit ? [] : [template.gitignore]),
								...(script ? [script] : []),
							]
						: [],
					sourcePaths,
					template,
					skipGit
				),
				{
					capturedKeys,
					...(processedFolder && {
						processed: {
							folder: processedFolder,
							config: processorConfig!,
						},
					}),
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
}
