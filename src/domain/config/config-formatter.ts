import path from "path";
import { failureReason } from "../../base/errors.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { ConfigFileReader } from "../../platform/config/config-file.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { JsoncComments } from "../../base/jsonc-comments.js";
import { ProjectText } from "../rojo/project-text.js";
import { configStructure } from "./config-structure.js";
import { ConfigValidator } from "./config-validator.js";
import { ROGEN_KEYS } from "./config.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

export class ConfigFormatter {
	private readonly reader: ConfigFileReader;

	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.reader = instantiationService.createInstance(
			ConfigFileReader,
			configStructure
		);
	}

	async format(file: string): Promise<Result<boolean, Diagnostic[]>> {
		const read = await tryWithAsync(() =>
			this.fileSystemService.readFile(file)
		);
		if (read.isErr())
			return err([
				errorDiagnostic(
					"config.unreadable",
					{ resource: file, position: { line: 1, column: 1 } },
					`the config could not be read: ${failureReason(read.error)}.`
				),
			]);
		const text = read.value;

		const parsed = this.reader.parse(text, file);
		if (parsed.isErr()) return err([...parsed.error.diagnostics]);
		const config = parsed.value;
		const validated = ConfigValidator.validateFile(config);
		if (validated.isErr()) return err(validated.error);
		const contents = config.model.contents;
		const formatted = ProjectText.ofConfig(
			"name" in contents
				? contents
				: { ...contents, name: path.basename(path.dirname(file)) },
			ROGEN_KEYS,
			undefined,
			JsoncComments.of(text)
		);
		if (formatted === text) return ok(false);
		const written = await tryWithAsync(() =>
			this.fileSystemService.writeFile(file, formatted)
		);
		if (written.isErr())
			return err([
				errorDiagnostic(
					"format.writeFailed",
					{ resource: file },
					`the config could not be written: ${failureReason(written.error)}.`
				),
			]);
		return ok(true);
	}
}
