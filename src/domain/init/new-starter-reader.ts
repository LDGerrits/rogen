import path from "path";
import { UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { DEFAULT_PROJECT_FILE, DEFAULT_SOURCE_PATH } from "../config/config.js";
import { Language, PlannedFile } from "../toolchain/toolchain.js";
import { GreeterSample } from "./greeter-sample.js";
import { InitDirectory } from "./init-directory.js";
import { InitQuestions } from "./init-questions.js";
import { InitKind } from "./init-service.js";
import { NewStarter } from "./new-starter.js";
import { ProjectCodeReader } from "./project-code-reader.js";
import { RobloxTsStarter } from "./roblox-ts-starter.js";
import { SampleGame } from "./sample-game.js";
import { StarterPlaces, StartingPlaces } from "./starter-places.js";
import { namedAfterServices } from "./tree-plan.js";

const LIFTED_HERE = `${DEFAULT_PROJECT_FILE} is here, which init lifts.`;

export function noPlacesBecause(
	directory: InitDirectory,
	kind: InitKind,
	language: Language,
	scaffolded: boolean
): string | undefined {
	if (kind !== "place") return `is for a place, not for a ${kind}.`;
	const later =
		"Start with a single place, then add places by hand, as the multi-place guide shows.";
	if (language.compiler && !scaffolded)
		return `starts a new multi-place ${language.copy.label} project, and this folder already has one. ${later}`;
	if (directory.hasHandWrittenProject)
		return `starts a new tree, and ${LIFTED_HERE} Move ${DEFAULT_PROJECT_FILE} away first, or leave --places out.`;
	if (directory.layout.templateFolders.length > 0)
		return `starts a new tree, and ${DEFAULT_SOURCE_PATH} is laid out as Rojo's place template, which init keeps. Leave --places out.`;
	if (directory.layout.serviceFolders.length > 0)
		return `starts a new tree, and ${namedAfterServices(directory.layout.serviceFolders)}, which init keeps. Leave --places out.`;
	if (directory.holdsCode)
		return `starts a new multi-place project, and this folder already has code. ${later}`;
	return undefined;
}

export class NewStarterReader {
	private readonly codeReader: ProjectCodeReader;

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
	}

	async read(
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
		const outside = await this.codeReader.outside(sourcePaths, language, [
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
		const template = await this.codeReader.template(
			"place",
			language,
			[],
			compiledPath
		);
		return ok(
			new NewStarter(
				await this.codeReader.code(
					language,
					sourcePaths,
					compiledPath,
					this.codeReader.mounts(language),
					outside
				),
				await this.codeReader.writes(
					[
						...(skipGit ? [] : [template.gitignore]),
						...(sample
							? this.sampleFiles(language, sourcePaths, places)
							: []),
						...(places?.files ?? []),
					],
					sourcePaths,
					template,
					skipGit
				),
				places,
				sample ? new SampleGame() : undefined,
				starter && {
					tool: starter.scaffold(places !== undefined),
					after: places ? [starter.scripts(places.place)] : [],
				}
			)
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

	private async severalPlaces(
		language: Language,
		starter: RobloxTsStarter | undefined
	): Promise<Result<boolean | undefined, UsageError>> {
		const problem = noPlacesBecause(
			this.directory,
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
}
