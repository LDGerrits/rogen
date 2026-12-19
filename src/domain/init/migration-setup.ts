import path from "path";
import { Result, ok } from "../../base/result.js";
import { commandWith, joinedWithAnd, shellWord } from "../../base/strings.js";
import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import { configStem } from "../config/config.js";
import { ConfigService } from "../config/config-service.js";
import { projectFileName } from "../rojo/rojo-project.js";
import { InitDirectory } from "./init-directory.js";
import { InitPlanBuilder } from "./init-plan-builder.js";
import { MigratedProject } from "./project-migration.js";
import { ProjectFiles } from "./project-files.js";
import { Setup } from "./setup.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

interface MigrationChoices {
	readonly projectFilesHint?: string;
	readonly serve?: string;
}

export class MigrationSetup implements Setup<MigrationChoices> {
	constructor(
		private readonly directory: InitDirectory,
		private readonly migrated: MigratedProject,
		@ConfigService private readonly configService: ConfigService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {}

	async ask(): Promise<Result<MigrationChoices | undefined, Diagnostic[]>> {
		const hint = await this.instantiationService
			.createInstance(ProjectFiles, this.directory.path)
			.projectFilesHint();
		const [first] = this.migrated.configs;
		return ok({
			...(hint && { projectFilesHint: hint }),
			...(first && {
				serve: commandWith(
					"rogen serve",
					await this.configService.referenceTo(
						path.join(this.directory.path, first.fileName),
						this.directory.path
					)
				),
			}),
		});
	}

	plan(choices: MigrationChoices, builder: InitPlanBuilder): void {
		const { migrated } = this;
		builder.setAction("migrate");
		builder.addSummary({ area: "Project", text: `From ${migrated.label}` });
		for (const { fileName, config } of migrated.configs) {
			builder.addSummary({
				area: "Code",
				routes: {
					config: fileName,
					sourcePaths: config.sourcePaths ?? [],
					routes: config.routes ?? {},
				},
			});
			builder.setConfig(config, undefined, fileName);
		}
		const replaced = new Set(migrated.from);
		for (const move of migrated.moves)
			if (replaced.has(move.from)) builder.addSetAside(move);
			else builder.addMove(move);
		for (const note of migrated.notes) builder.addNote(note);
		for (const warning of migrated.warnings) builder.addWarning(warning);
		builder.addEdit(...migrated.edits);
		if (choices.projectFilesHint) builder.addEdit(choices.projectFilesHint);
		const files = migrated.configs.map(({ fileName }) => fileName);
		if (files.length > 0)
			builder.addEdit(
				files.length > 1
					? `Edit ${joinedWithAnd(files)}; Rogen generates their project files from them.`
					: `Edit ${files[0]}; Rogen generates ${MigrationSetup.projectFileOf(files[0])} from it.`
			);
		const tracked = files
			.map(MigrationSetup.projectFileOf)
			.filter((file) => this.directory.tracks(file));
		if (tracked.length > 0)
			builder.addEdit(
				`Rogen writes ${joinedWithAnd(tracked)} now, so git can stop tracking ${tracked.length === 1 ? "it" : "them"}: git rm --cached ${tracked.map(shellWord).join(" ")}`
			);
		if (choices.serve) builder.addServe(choices.serve);
	}

	private static projectFileOf(fileName: string): string {
		return projectFileName(configStem(fileName)!);
	}
}
