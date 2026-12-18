import { Result, err, ok } from "../../base/result.js";
import { relativeTo, toNative } from "../../base/path.js";
import {
	ConfigArguments,
	ConfigEntry,
	ConfigService,
} from "../../domain/config/config-service.js";
import {
	AbstractCommand,
	registerCommand,
} from "../../platform/commands/commands.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import {
	DiagnosticJson,
	diagnosticShape,
	diagnosticToJson,
} from "../../platform/diagnostics/diagnostic-json.js";
import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import { CommandLine, JsonOption } from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import { LogService } from "../../platform/log/log-service.js";

const FmtProjectOptions = [JsonOption] as const;

const FmtProjectOutput = OutputShape.object({
	changed: OutputShape.boolean,
	files: OutputShape.array(
		OutputShape.object({
			file: OutputShape.string,
			outcome: OutputShape.enum("wrote", "unchanged", "notWritten"),
			diagnostics: OutputShape.array(diagnosticShape),
		})
	),
});

interface FormattedFile {
	readonly file: string;
	readonly outcome: "wrote" | "unchanged" | "notWritten";
	readonly diagnostics: readonly DiagnosticJson[];
}

function formattedFile(
	file: string,
	formatted: Result<boolean, Diagnostic[]>,
	cwd: string
): FormattedFile {
	return {
		file: toNative(file),
		outcome: formatted.isErr()
			? "notWritten"
			: formatted.value
				? "wrote"
				: "unchanged",
		diagnostics: formatted.isErr()
			? formatted.error.map((diagnostic) =>
					diagnosticToJson(diagnostic, cwd)
				)
			: [],
	};
}

registerCommand(
	class FmtProjectCommand extends AbstractCommand<typeof FmtProjectOptions> {
		constructor() {
			super({
				id: "fmt-project",
				metadata: {
					summary:
						"Formats a .rogen.json the way 'rojo fmt-project' does",
					description:
						"Formats default.rogen.json (else default.project.json), or the configs you name, as 'rojo fmt-project' formats a project file, with Rogen's keys before the tree. Comments stay with the entry they were written with. A config with errors fails the command and is not written; a warning does not stop it.",
					args: ConfigArguments,
					options: FmtProjectOptions,
					output: { document: FmtProjectOutput },
					effects: ["writesFiles"],
					exitCodes: {
						"1": "a config has errors, or a file could not be written",
					},
					examples: [
						"rogen fmt-project",
						"rogen fmt-project lobby",
						"rogen fmt-project --json",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof FmtProjectOptions>
		): Promise<Result<void, Error>> {
			const logService = accessor.get(LogService);
			const fileSystemService = accessor.get(FileSystemService);
			const cwd = accessor.get(EnvironmentService).cwd;

			const configService = accessor.get(ConfigService);
			const selection = await configService.select(line.positionals);
			if (selection.isErr()) return selection;
			for (const note of selection.value.notes) logService.warn(note);

			const files: FormattedFile[] = [];
			const failures: Diagnostic[] = [];
			for (const file of await this.filesOf(
				selection.value.entries,
				fileSystemService
			)) {
				const formatted = await configService.format(file);
				if (formatted.isErr()) failures.push(...formatted.error);
				const entry = formattedFile(file, formatted, cwd);
				files.push(entry);
				if (entry.outcome === "wrote")
					logService.debug(`Formatted ${relativeTo(cwd, file)}.`);
			}
			const failure = DiagnosticsError.of(failures);
			if (line.options.json)
				return this.printJson(
					logService,
					{
						changed: files.some(
							({ outcome }) => outcome === "wrote"
						),
						files,
					},
					failure
				);
			return failure ? err(failure) : ok(undefined);
		}

		private async filesOf(
			entries: readonly ConfigEntry[],
			fileSystemService: FileSystemService
		): Promise<string[]> {
			const found = [];
			for (const { file } of entries)
				if (await fileSystemService.exists(file)) found.push(file);
			return found;
		}
	}
);
